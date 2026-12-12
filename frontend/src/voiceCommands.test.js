import assert from "node:assert/strict";
import test from "node:test";
import { getDirectVoiceReply, parseVoiceCommand } from "./voiceCommands.js";

test("recognizes direct navigation commands", () => {
  assert.deepEqual(parseVoiceCommand("Open my dashboard"), {
    action: "open_dashboard",
  });
  assert.deepEqual(parseVoiceCommand("Show previous recommendations"), {
    action: "open_prediction_history",
  });
  assert.deepEqual(parseVoiceCommand("Open crop library"), {
    action: "navigate_to_page",
    page: "crop_library",
  });
});

test("extracts numeric and spoken English values without an AI request", () => {
  assert.deepEqual(
    parseVoiceCommand(
      "Recommend a crop with nitrogen ninety, phosphorus 40, potassium fifty"
    ),
    {
      action: "submit_crop_prediction_with_values",
      values: { N: 90, P: 40, K: 50 },
    }
  );
  assert.deepEqual(parseVoiceCommand("temperature twenty five point five"), {
    action: "fill_recommendation_form",
    values: { temperature: 25.5 },
  });
});

test("recognizes Hindi and Telugu field labels and values", () => {
  assert.deepEqual(parseVoiceCommand("नाइट्रोजन नब्बे"), {
    action: "fill_recommendation_form",
    values: { N: 90 },
  });
  assert.deepEqual(parseVoiceCommand("నత్రజని తొంభై"), {
    action: "fill_recommendation_form",
    values: { N: 90 },
  });
  assert.deepEqual(parseVoiceCommand("நைட்ரஜன் தொண்ணூறு"), {
    action: "fill_recommendation_form",
    values: { N: 90 },
  });
  assert.deepEqual(parseVoiceCommand("ನೈಟ್ರೋಜನ್ ತೊಂಬತ್ತು"), {
    action: "fill_recommendation_form",
    values: { N: 90 },
  });
  assert.deepEqual(
    parseVoiceCommand(
      "నాకు పంట సిఫార్సు చేయండి. నైట్రోజన్ 90, ఫాస్ఫరస్ 42, పొటాషియం 43."
    ),
    {
      action: "submit_crop_prediction_with_values",
      values: { N: 90, P: 42, K: 43 },
    }
  );
});

test("does not submit values unless the transcript asks for a prediction", () => {
  assert.deepEqual(parseVoiceCommand("Nitrogen 90, phosphorus 40, potassium 50"), {
    action: "fill_recommendation_form",
    values: { N: 90, P: 40, K: 50 },
  });
  assert.equal(
    parseVoiceCommand("I measured nitrogen 90, phosphorus 40 and potassium 50; what do you recommend?")?.action,
    "fill_recommendation_form"
  );
});

test("leaves ambiguous agricultural questions for the AI path", () => {
  assert.equal(parseVoiceCommand("How can I improve soil fertility?"), null);
});

test("keeps direct action replies in the recognized language", () => {
  assert.equal(
    getDirectVoiceReply("open_dashboard", { ok: true }, "డ్యాష్‌బోర్డ్"),
    "డాష్‌బోర్డ్ తెరవబడింది."
  );
  assert.equal(
    getDirectVoiceReply(
      "fill_recommendation_form",
      { ok: true, missing_parameters: ["Nitrogen"] },
      "நைட்ரஜன்"
    ),
    "கேட்ட மதிப்புகளை நிரப்பினேன். இவற்றை வழங்கவும்: நைட்ரஜன்."
  );
  assert.match(
    getDirectVoiceReply(
      "submit_crop_prediction_with_values",
      { ok: true, missing_parameters: ["Temperature", "Humidity"] },
      "పంట సిఫార్సు చేయండి"
    ),
    /ఉష్ణోగ్రత, తేమ/
  );
  assert.match(
    getDirectVoiceReply(
      "submit_crop_prediction_with_values",
      { ok: true, recommended_crop: "rice" },
      "నాకు పంట సిఫార్సు చేయండి"
    ),
    /rice/
  );
});
