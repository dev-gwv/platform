/**
 * The API is going down (a deploy). Senders look at this between messages:
 * what they had taken but not started goes back to the queue, instead of
 * being left "sending" for ever by a process that no longer exists
 * (25 Dec review). What was mid-send when the process died is found at the
 * next start by releaseStranded() and marked not sent, with CUT_OFF_NOTE.
 */
let stopping = false

export const sendersStopping = (): boolean => stopping

export function stopSenders(): void {
  stopping = true
}

/** For tests. */
export function resumeSenders(): void {
  stopping = false
}

/** The words on a message whose send was cut off: it may have gone. */
export const CUT_OFF_NOTE = 'The server restarted while this was going out. Look at the chat before you send it again.'
