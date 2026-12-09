import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {EngineConnection} from './engine-connection.js';
import {EngineUnavailableError} from './engine-errors.js';

const defaultRestartDelaysMilliseconds = [250, 1000, 4000];
const stableUptimeMicroseconds = 10 * GLib.USEC_PER_SEC;
const shutdownTimeoutMilliseconds = 2000;

/**
 * The image processing engine, kept running for the life of the application.
 *
 * Wraps one {@link EngineConnection} at a time. When the engine crashes, pending
 * requests fail with {@link EngineUnavailableError} and a new engine is started
 * after a delay. The engine starts with no state, so listeners of `restarted`
 * must send it again (the open image, the current adjustments).
 *
 * Signals:
 * - `restarted`: a replacement engine is running after a crash.
 * - `failed`: the engine kept crashing and will not be restarted again.
 */
export const Engine = GObject.registerClass({
    Signals: {
        'restarted': {},
        'failed': {},
    },
}, class Engine extends GObject.Object {
    #commandLine;
    #restartDelaysMilliseconds;
    #connection = null;
    #consecutiveCrashCount = 0;
    #startTimeMicroseconds = 0;
    #restartSourceId = 0;
    #isStopping = false;

    /**
     * @param {object} options - how to run the engine
     * @param {string[]} options.commandLine - the engine executable followed by its arguments
     * @param {number[]} [options.restartDelaysMilliseconds] - how long to wait before each
     *   restart after consecutive crashes; once used up, the engine is given up on. A run
     *   longer than ten seconds counts as stable and starts the sequence over.
     */
    constructor({commandLine, restartDelaysMilliseconds = defaultRestartDelaysMilliseconds}) {
        super();
        this.#commandLine = commandLine;
        this.#restartDelaysMilliseconds = restartDelaysMilliseconds;
    }

    /** Starts the engine process. Call once, before any request. */
    start() {
        this.#isStopping = false;
        this.#connect();
    }

    /**
     * Sends one command to the engine. Responses are matched by request, so
     * concurrent requests may settle in any order.
     *
     * @param {object} message - the command and its parameters, e.g. `{command: 'ping'}`
     * @returns {Promise<object>} the `result` object of the engine's response
     * @throws {EngineError} when the engine answers with an error
     * @throws {EngineUnavailableError} when no engine is running or it exits before answering
     */
    request(message) {
        if (this.#connection === null) {
            return Promise.reject(new EngineUnavailableError('The engine is not running'));
        }
        return this.#connection.request(message);
    }

    /**
     * Checks that the engine is alive and responsive.
     *
     * @returns {Promise<string>} the engine version
     */
    async ping() {
        const result = await this.request({command: 'ping'});
        return result.version;
    }

    /**
     * Shuts the engine down, blocking for up to two seconds while it exits.
     * Pending requests fail with {@link EngineUnavailableError}.
     */
    stop() {
        this.#isStopping = true;
        this.#cancelScheduledRestart();
        this.#connection?.close(shutdownTimeoutMilliseconds);
        this.#connection = null;
    }

    #connect() {
        this.#startTimeMicroseconds = GLib.get_monotonic_time();
        try {
            const connection = new EngineConnection(this.#commandLine);
            this.#connection = connection;
            connection.exited.then(() => this.#handleExit(connection));
        } catch (spawnError) {
            logError(spawnError, 'Could not start the engine');
            this.#handleCrash();
        }
    }

    #handleExit(connection) {
        if (this.#isStopping || connection !== this.#connection) {
            return;
        }
        this.#connection = null;
        console.warn('The engine exited unexpectedly');
        this.#handleCrash();
    }

    #handleCrash() {
        if (this.#ranStably()) {
            this.#consecutiveCrashCount = 0;
        }
        const restartDelayMilliseconds = this.#restartDelaysMilliseconds[this.#consecutiveCrashCount];
        this.#consecutiveCrashCount++;
        if (restartDelayMilliseconds === undefined) {
            console.warn('The engine keeps crashing, giving up on it');
            this.emit('failed');
            return;
        }
        this.#scheduleRestart(restartDelayMilliseconds);
    }

    #ranStably() {
        return GLib.get_monotonic_time() - this.#startTimeMicroseconds >= stableUptimeMicroseconds;
    }

    #scheduleRestart(delayMilliseconds) {
        this.#restartSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMilliseconds, () => {
            this.#restartSourceId = 0;
            this.#connect();
            if (this.#connection !== null) {
                this.emit('restarted');
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    #cancelScheduledRestart() {
        if (this.#restartSourceId === 0) {
            return;
        }
        GLib.source_remove(this.#restartSourceId);
        this.#restartSourceId = 0;
    }
});
