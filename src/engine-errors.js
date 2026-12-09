/**
 * The engine received the request but could not carry it out.
 * The message comes from the engine and is meant for logs, not for users.
 */
export class EngineError extends Error {
    name = 'EngineError';
}

/**
 * The request never got an answer because no engine was running: it was
 * stopped, it crashed, or it is being restarted.
 */
export class EngineUnavailableError extends Error {
    name = 'EngineUnavailableError';
}
