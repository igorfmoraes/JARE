import GLib from 'gi://GLib';
import {exit} from 'system';

const signalTimeoutMilliseconds = 5000;
const tests = [];

/**
 * Registers a test. Tests run one after another, in registration order.
 *
 * @param {string} name - what the test checks, as a sentence
 * @param {Function} body - the test; may be async, and fails by throwing
 */
export function test(name, body) {
    tests.push({name, body});
}

/**
 * Runs every registered test inside a main loop, prints one line per test,
 * then exits the process with 0 if all passed, 1 otherwise.
 *
 * @param {object} [options] - how to run the tests
 * @param {Function} [options.afterAll] - cleanup to run once every test has finished
 */
export function runTestsAndExit({afterAll = () => {}} = {}) {
    let exitStatus = 1;
    const mainLoop = new GLib.MainLoop(null, false);
    runTests().then(status => {
        exitStatus = status;
    }).finally(() => {
        afterAll();
        mainLoop.quit();
    });
    mainLoop.run();
    exit(exitStatus);
}

/**
 * Throws when `condition` is false.
 *
 * @param {boolean} condition - what must hold
 * @param {string} message - what went wrong otherwise
 */
export function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

/**
 * Waits until `promise` rejects with an instance of `errorType`.
 *
 * @param {Promise} promise - the operation expected to fail
 * @param {Function} errorType - the expected error class
 */
export async function expectRejection(promise, errorType) {
    try {
        await promise;
    } catch (error) {
        assert(error instanceof errorType, `expected ${errorType.name}, got ${error}`);
        return;
    }
    throw new Error(`expected a rejection with ${errorType.name}`);
}

/**
 * Waits for the next emission of a signal, failing after five seconds.
 *
 * @param {GObject.Object} emitter - the object emitting the signal
 * @param {string} signalName - the signal to wait for
 * @returns {Promise<Array>} the signal's arguments, without the emitter
 */
export function waitForSignal(emitter, signalName) {
    return new Promise((resolve, reject) => {
        const timeoutSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, signalTimeoutMilliseconds, () => {
            emitter.disconnect(handlerId);
            reject(new Error(`'${signalName}' was not emitted`));
            return GLib.SOURCE_REMOVE;
        });
        const handlerId = emitter.connect(signalName, (_emitter, ...signalArguments) => {
            GLib.source_remove(timeoutSourceId);
            emitter.disconnect(handlerId);
            resolve(signalArguments);
        });
    });
}

async function runTests() {
    let failureCount = 0;
    for (const {name, body} of tests) {
        try {
            await body();
            print(`ok - ${name}`);
        } catch (error) {
            failureCount++;
            print(`not ok - ${name}: ${error.message}`);
        }
    }
    print(`${tests.length - failureCount} passed, ${failureCount} failed`);
    return failureCount === 0 ? 0 : 1;
}
