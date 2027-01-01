/**
 * Voice round (V4): which stops also end listening.
 *
 * Skydive: "double-tap Esc outside Skydive's text box to stop Skydive from taking actions, listening, and seeing your
 * screen" (Skydive.exe offsets 11160144–11160192, CONFIRMED BY REA). SPIDY's Esc Esc, stop shortcut, Stop button and
 * closing the session now do the same: the task stops, the screen is no longer watched, and a spoken-command session ends.
 * With the wake word on, the microphone goes back to waiting for "Hey Spidy" (Skydive has no wake word).
 *
 * A spoken "stop" keeps listening on purpose: the person is talking, and the next instruction usually follows at once.
 * A stop that SPIDY makes itself (the helper restarting, input monitoring lost, a permission turned off) or that the main
 * SPIDY assistant asks for does not take the person's microphone away either.
 */
const ENDS_LISTENING = new Set(['Stopped with Esc Esc', 'Stopped with the stop shortcut', 'Stopped', 'Session closed']);

export function stopEndsListening(why: string): boolean { return ENDS_LISTENING.has(why); }
