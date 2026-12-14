export function disconnectAudioProcessor(processor) {
  if (!processor) return;
  if (processor.port) {
    processor.port.onmessage = null;
    processor.port.close();
  }
  if ("onaudioprocess" in processor) processor.onaudioprocess = null;
  processor.disconnect();
}

export function invalidateVoiceSession(sessionRef, sessionId = sessionRef.current) {
  if (sessionRef.current !== sessionId) return false;
  sessionRef.current += 1;
  return true;
}
