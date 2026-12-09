import GLib from 'gi://GLib';
import {exit, programArgs} from 'system';

import {Engine} from '../src/engine.js';
import {EngineError, EngineUnavailableError} from '../src/engine-errors.js';

const [engineExecutablePath, fakeEnginesDirectory] = programArgs;
const signalTimeoutMilliseconds = 5000;
const tests = [];

function test(name, body) {
    tests.push({name, body});
}

function fakeEngine(scriptName) {
    return [GLib.build_filenamev([fakeEnginesDirectory, scriptName])];
}

async function withEngine(options, body) {
    const engine = new Engine(options);
    try {
        await body(engine);
    } finally {
        engine.stop();
    }
}

function waitForSignal(emitter, signalName) {
    return new Promise((resolve, reject) => {
        const timeoutSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, signalTimeoutMilliseconds, () => {
            emitter.disconnect(handlerId);
            reject(new Error(`'${signalName}' was not emitted`));
            return GLib.SOURCE_REMOVE;
        });
        const handlerId = emitter.connect(signalName, () => {
            GLib.source_remove(timeoutSourceId);
            emitter.disconnect(handlerId);
            resolve();
        });
    });
}

async function expectRejection(promise, errorType) {
    try {
        await promise;
    } catch (error) {
        assert(error instanceof errorType, `expected ${errorType.name}, got ${error}`);
        return;
    }
    throw new Error(`expected a rejection with ${errorType.name}`);
}

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

test('ping answers with the engine version', () => withEngine(
    {commandLine: [engineExecutablePath]},
    async engine => {
        engine.start();
        const version = await engine.ping();
        assert(/^\d+\.\d+\.\d+$/.test(version), `unexpected version ${version}`);
    }));

test('concurrent requests settle by id, not by arrival order', () => withEngine(
    {commandLine: fakeEngine('reversed-order-engine.sh')},
    async engine => {
        engine.start();
        const [first, second] = await Promise.all([
            engine.request({command: 'first'}),
            engine.request({command: 'second'}),
        ]);
        assert(first.answered === 'first', `first request got ${first.answered}`);
        assert(second.answered === 'second', `second request got ${second.answered}`);
    }));

test('an error response rejects with EngineError', () => withEngine(
    {commandLine: [engineExecutablePath]},
    async engine => {
        engine.start();
        await expectRejection(engine.request({command: 'explode'}), EngineError);
        await engine.ping();
    }));

test('a crash fails pending requests and restarts the engine', () => withEngine(
    {commandLine: fakeEngine('crashing-engine.sh'), restartDelaysMilliseconds: [10]},
    async engine => {
        const restarted = waitForSignal(engine, 'restarted');
        engine.start();
        await expectRejection(engine.request({command: 'ping'}), EngineUnavailableError);
        await restarted;
    }));

test('gives up once the restart delays are used up', () => withEngine(
    {commandLine: fakeEngine('crashing-engine.sh'), restartDelaysMilliseconds: [10]},
    async engine => {
        const restarted = waitForSignal(engine, 'restarted');
        const failed = waitForSignal(engine, 'failed');
        engine.start();
        await expectRejection(engine.request({command: 'ping'}), EngineUnavailableError);
        await restarted;
        await expectRejection(engine.request({command: 'ping'}), EngineUnavailableError);
        await failed;
        await expectRejection(engine.request({command: 'ping'}), EngineUnavailableError);
    }));

test('a missing executable counts as a crash', () => withEngine(
    {commandLine: ['/nonexistent/jare-engine'], restartDelaysMilliseconds: []},
    async engine => {
        const failed = waitForSignal(engine, 'failed');
        engine.start();
        await failed;
    }));

test('stop fails pending requests and every later one', () => withEngine(
    {commandLine: fakeEngine('reversed-order-engine.sh')},
    async engine => {
        engine.start();
        const pending = engine.request({command: 'never answered'});
        engine.stop();
        await expectRejection(pending, EngineUnavailableError);
        await expectRejection(engine.ping(), EngineUnavailableError);
    }));

test('stop kills an engine that ignores its closed input', () => withEngine(
    {commandLine: fakeEngine('stubborn-engine.sh')},
    engine => {
        engine.start();
        const startMicroseconds = GLib.get_monotonic_time();
        engine.stop();
        const elapsedSeconds = (GLib.get_monotonic_time() - startMicroseconds) / GLib.USEC_PER_SEC;
        assert(elapsedSeconds < 3, `stop took ${elapsedSeconds} seconds`);
    }));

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

let exitStatus = 1;
const mainLoop = new GLib.MainLoop(null, false);
runTests().then(status => {
    exitStatus = status;
}).finally(() => mainLoop.quit());
mainLoop.run();
exit(exitStatus);
