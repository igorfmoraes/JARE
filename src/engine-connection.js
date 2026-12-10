import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EngineError, EngineUnavailableError} from './engine-errors.js';

Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish_utf8');
Gio._promisify(Gio.OutputStream.prototype, 'write_all_async');

/**
 * One running `jare-engine` process and the conversation with it.
 *
 * Requests are written as JSON lines to the engine's standard input. Responses
 * are read from its standard output and paired with their request by `id` only,
 * so the engine may answer in any order. Standard error is inherited, so engine
 * diagnostics show up in the application's own log.
 *
 * A connection is single-use: once the process exits, create a new one.
 */
export class EngineConnection {
    #subprocess;
    #requestStream;
    #responseStream;
    #readCancellable = new Gio.Cancellable();
    #pendingRequests = new Map();
    #nextRequestId = 1;
    #lastWrite = Promise.resolve();
    #hasExited = false;

    /**
     * Resolves once the process has exited, for any reason. Never rejects.
     *
     * @type {Promise<void>}
     */
    exited;

    /**
     * Starts the engine process.
     *
     * @param {string[]} commandLine - the engine executable followed by its arguments
     * @throws {GLib.Error} when the process cannot be started
     */
    constructor(commandLine) {
        this.#subprocess = Gio.Subprocess.new(
            commandLine,
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        this.#requestStream = this.#subprocess.get_stdin_pipe();
        this.#responseStream = new Gio.DataInputStream({baseStream: this.#subprocess.get_stdout_pipe()});
        this.exited = new Promise(resolve => this.#watchForExit(resolve));
        this.#readResponses();
    }

    /**
     * Sends one command to the engine.
     *
     * @param {object} message - the command and its parameters, e.g. `{command: 'ping'}`
     * @returns {Promise<object>} the `result` object of the engine's response
     * @throws {EngineError} when the engine answers with an error
     * @throws {EngineUnavailableError} when the process exits before answering
     */
    request(message) {
        if (this.#hasExited) {
            return Promise.reject(new EngineUnavailableError('The engine is not running'));
        }

        const id = this.#nextRequestId++;
        const response = new Promise((resolve, reject) => {
            this.#pendingRequests.set(id, {resolve, reject});
        });
        this.#writeLine(JSON.stringify({id, ...message}))
            .catch(writeError => this.#takePendingRequest(id)?.reject(new EngineUnavailableError(writeError.message)));
        return response;
    }

    /**
     * Asks the engine to exit by closing its input, and blocks until it does.
     * An engine still running after the timeout is killed.
     *
     * @param {number} timeoutMilliseconds - how long to wait before killing the engine
     */
    close(timeoutMilliseconds) {
        this.#readCancellable.cancel();
        if (this.#closeRequests()) {
            this.#blockUntilExited(timeoutMilliseconds);
        }
        if (!this.#hasExited) {
            this.#subprocess.force_exit();
        }
    }

    /** @returns {boolean} whether the engine was told to exit, rather than left to be killed */
    #closeRequests() {
        try {
            this.#requestStream.close(null);
            return true;
        } catch (closeError) {
            // A request still being written keeps the stream busy, and waiting
            // for it would need the main loop, which is not running here.
            if (!closeError.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.PENDING)) {
                logError(closeError, 'Could not ask the engine to exit');
            }
            return false;
        }
    }

    #watchForExit(onExited) {
        // A plain callback rather than a promise: close() blocks inside JavaScript,
        // where promise continuations cannot run, but GLib callbacks still do.
        this.#subprocess.wait_async(null, (subprocess, result) => {
            this.#finishWaiting(result);
            this.#hasExited = true;
            this.#rejectPendingRequests();
            onExited();
        });
    }

    #finishWaiting(result) {
        try {
            this.#subprocess.wait_finish(result);
        } catch (waitError) {
            logError(waitError, 'Could not watch the engine process');
        }
    }

    async #readResponses() {
        try {
            await this.#readResponseLines();
        } catch (readError) {
            if (!readError.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                logError(readError, 'Could not read from the engine');
            }
        }
    }

    async #readResponseLines() {
        for (;;) {
            const [line] = await this.#responseStream.read_line_async(
                GLib.PRIORITY_DEFAULT, this.#readCancellable);
            if (line === null) {
                return;
            }
            this.#handleResponseLine(line);
        }
    }

    #handleResponseLine(line) {
        const response = parseResponse(line);
        if (response === null) {
            return;
        }
        if (response.id === null) {
            console.warn(`The engine could not read a request: ${response.error?.message}`);
            return;
        }
        const pendingRequest = this.#takePendingRequest(response.id);
        if (pendingRequest === undefined) {
            console.warn(`The engine answered request ${response.id}, which is not pending`);
            return;
        }
        if ('error' in response) {
            pendingRequest.reject(new EngineError(response.error.message));
        } else {
            pendingRequest.resolve(response.result);
        }
    }

    #takePendingRequest(id) {
        const pendingRequest = this.#pendingRequests.get(id);
        this.#pendingRequests.delete(id);
        return pendingRequest;
    }

    #rejectPendingRequests() {
        const error = new EngineUnavailableError('The engine exited before answering');
        for (const pendingRequest of this.#pendingRequests.values()) {
            pendingRequest.reject(error);
        }
        this.#pendingRequests.clear();
    }

    #writeLine(line) {
        const bytes = new TextEncoder().encode(`${line}\n`);
        // Writes are chained because a Gio stream refuses a new write while one is in flight.
        this.#lastWrite = this.#lastWrite
            .catch(() => {})
            .then(() => this.#requestStream.write_all_async(bytes, GLib.PRIORITY_DEFAULT, null));
        return this.#lastWrite;
    }

    #blockUntilExited(timeoutMilliseconds) {
        let hasTimedOut = false;
        const timeoutSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMilliseconds, () => {
            hasTimedOut = true;
            return GLib.SOURCE_REMOVE;
        });
        // Application shutdown cannot wait for a promise, so the main context is
        // iterated by hand until the exit watch fires or the timeout does.
        const mainContext = GLib.MainContext.default();
        while (!this.#hasExited && !hasTimedOut) {
            mainContext.iteration(true);
        }
        if (!hasTimedOut) {
            GLib.source_remove(timeoutSourceId);
        }
    }
}

function parseResponse(line) {
    try {
        return JSON.parse(line);
    } catch (parseError) {
        console.warn(`The engine sent something that is not JSON: ${parseError.message}`);
        return null;
    }
}
