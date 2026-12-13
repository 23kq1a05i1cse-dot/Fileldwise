import assert from "node:assert/strict";
import test from "node:test";

import { getChatStorageKeys } from "./chatStorage.js";

test("chat storage is isolated by authenticated user and guest scope", () => {
  const firstUser = getChatStorageKeys(12);
  const secondUser = getChatStorageKeys(34);
  const guest = getChatStorageKeys(null);

  assert.notEqual(firstUser.messages, secondUser.messages);
  assert.notEqual(firstUser.conversation, secondUser.conversation);
  assert.notEqual(firstUser.messages, guest.messages);
  assert.deepEqual(firstUser, getChatStorageKeys(12));
});
