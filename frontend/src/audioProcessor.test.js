import assert from "node:assert/strict";
import test from "node:test";
import {
  disconnectAudioProcessor,
  invalidateVoiceSession,
} from "./audioProcessor.js";

test("disconnects a ScriptProcessorNode without assuming it has a port", () => {
  let disconnected = false;
  const processor = {
    onaudioprocess() {},
    disconnect() {
      disconnected = true;
    },
  };

  disconnectAudioProcessor(processor);

  assert.equal(processor.onaudioprocess, null);
  assert.equal(disconnected, true);
});

test("clears the AudioWorklet port handler before disconnecting", () => {
  let portClosed = false;
  let disconnected = false;
  const processor = {
    port: {
      onmessage() {},
      close() {
        portClosed = true;
      },
    },
    disconnect() {
      disconnected = true;
    },
  };

  disconnectAudioProcessor(processor);

  assert.equal(processor.port.onmessage, null);
  assert.equal(portClosed, true);
  assert.equal(disconnected, true);
});

test("invalidates a pending voice startup when its Sarvam session errors", () => {
  const sessionRef = { current: 12 };

  assert.equal(invalidateVoiceSession(sessionRef, 12), true);
  assert.equal(sessionRef.current, 13);
  assert.equal(invalidateVoiceSession(sessionRef, 12), false);
  assert.equal(sessionRef.current, 13);
});
