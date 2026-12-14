import assert from "node:assert/strict";
import test from "node:test";
import {
  detectVoiceLanguage,
  getDirectVoiceReply,
  getSpeechLanguage,
  parseVoiceCommand,
  resolveVoiceNavigationTarget,
} from "./voiceCommands.js";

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
  assert.deepEqual(parseVoiceCommand("Go to crop recommendation"), {
    action: "open_new_recommendation",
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

test("selects Sarvam TTS language from the recognized speech before the AI reply", () => {
  const transcripts = [
    ["Show dashboard", "en-IN"],
    ["मेरा इतिहास दिखाओ", "hi-IN"],
    ["నా చరిత్ర చూపించు", "te-IN"],
    ["என் வரலாற்றைக் காட்டு", "ta-IN"],
    ["ನನ್ನ ಪ್ರೊಫೈಲ್ ತೋರಿಸಿ", "kn-IN"],
    ["എന്റെ പ്രൊഫൈൽ കാണിക്കൂ", "ml-IN"],
  ];

  for (const [transcript, language] of transcripts) {
    assert.equal(getSpeechLanguage("auto", transcript), language, transcript);
  }
  assert.equal(getSpeechLanguage("hi-IN", "English answer"), "hi-IN");
  assert.equal(getSpeechLanguage("unknown", "മലയാളം മറുപടി"), "ml-IN");
});

test("extracts all seven crop inputs and prediction intent in each supported language", () => {
  const expected = {
    action: "submit_crop_prediction_with_values",
    values: {
      N: 90,
      P: 42,
      K: 43,
      temperature: 25,
      humidity: 60,
      ph: 6.5,
      rainfall: 100,
    },
  };
  const transcripts = [
    "Recommend a crop using these soil values: nitrogen 90, phosphorus 42, potassium 43, temperature 25, humidity 60, soil pH 6.5, rainfall 100.",
    "फसल की सिफारिश करें: नाइट्रोजन 90, फॉस्फोरस 42, पोटैशियम 43, तापमान 25, आर्द्रता 60, पीएच 6.5, वर्षा 100।",
    "పంటను సిఫారసు చేయండి: నత్రజని 90, భాస్వరం 42, పొటాషియం 43, ఉష్ణోగ్రత 25, తేమ 60, పిహెచ్ 6.5, వర్షపాతం 100.",
    "பயிர் பரிந்துரைக்கவும்: நைட்ரஜன் 90, பாஸ்பரஸ் 42, பொட்டாசியம் 43, வெப்பநிலை 25, ஈரப்பதம் 60, பிஹெச் 6.5, மழை 100.",
    "ಬೆಳೆ ಶಿಫಾರಸು ಮಾಡಿ: ಸಾರಜನಕ 90, ರಂಜಕ 42, ಪೊಟ್ಯಾಸಿಯಂ 43, ತಾಪಮಾನ 25, ಆರ್ದ್ರತೆ 60, ಪಿಹೆಚ್ 6.5, ಮಳೆ 100.",
    "വിള ശുപാർശ ചെയ്യൂ: നൈട്രജൻ 90, ഫോസ്ഫറസ് 42, പൊട്ടാസ്യം 43, താപനില 25, ഈർപ്പം 60, പി എച്ച് 6.5, മഴ 100.",
    "ফসলের পরামর্শ দিন: নাইট্রোজেন 90, ফসফরাস 42, পটাশিয়াম 43, তাপমাত্রা 25, আর্দ্রতা 60, পিএইচ 6.5, বৃষ্টি 100।",
    "पीक शिफारस करा: नायट्रोजन 90, स्फुरद 42, पालाश 43, तापमान 25, आर्द्रता 60, पीएच 6.5, पाऊस 100.",
  ];

  for (const transcript of transcripts) {
    assert.deepEqual(parseVoiceCommand(transcript), expected, transcript);
  }
});

test("recognizes multilingual history navigation and Sarvam language codes", () => {
  const transcripts = [
    "Show my prediction history",
    "నా సిఫారసుల చరిత్ర చూపించు",
    "भविष्यवाणी का इतिहास दिखाओ",
    "கணிப்பு வரலாறு",
    "ಭವಿಷ್ಯವಾಣಿ ಇತಿಹಾಸ",
    "പ്രവചന ചരിത്രം",
    "পূর্বাভাসের ইতিহাস",
    "माझ्या भविष्यवाणीचा इतिहास",
  ];
  for (const transcript of transcripts) {
    assert.deepEqual(parseVoiceCommand(transcript), {
      action: "open_prediction_history",
    });
  }

  assert.equal(detectVoiceLanguage("Show history", "mr-IN"), "mr");
  assert.equal(detectVoiceLanguage("माझ्या शेतासाठी पीक सुचवा"), "mr");
  assert.equal(detectVoiceLanguage("माझा dashboard उघडा"), "mr");
  assert.equal(
    getDirectVoiceReply("open_dashboard", { ok: true }, "Show dashboard", "mr-IN"),
    "डॅशबोर्ड उघडले आहे."
  );
});

test("recognizes natural navigation phrases across supported languages", () => {
  const cases = [
    ["Take me to my dashboard", "open_dashboard"],
    ["मुझे डैशबोर्ड पर ले चलो", "open_dashboard"],
    ["నా డ్యాష్‌బోర్డ్ చూపించు", "open_dashboard"],
    ["என் டாஷ்போர்டைக் காட்டு", "open_dashboard"],
    ["ನನ್ನ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್ ತೋರಿಸಿ", "open_dashboard"],
    ["എന്റെ ഡാഷ്ബോർഡ് കാണിക്കൂ", "open_dashboard"],
    ["Show my prediction history", "open_prediction_history"],
    ["मेरा इतिहास दिखाओ", "open_prediction_history"],
    ["నా చరిత్ర చూపించు", "open_prediction_history"],
    ["என் வரலாற்றைக் காட்டு", "open_prediction_history"],
    ["ನನ್ನ ಹಳೆಯ ಶಿಫಾರಸುಗಳನ್ನು ತೋರಿಸಿ", "open_prediction_history"],
    ["എന്റെ പഴയ ശുപാർശകൾ കാണിക്കൂ", "open_prediction_history"],
    ["Open crop library", "navigate_to_page", "crop_library"],
    ["फसलों की सूची दिखाओ", "navigate_to_page", "crop_library"],
    ["పంటల లైబ్రరీ", "navigate_to_page", "crop_library"],
    ["பயிர்களின் பட்டியலைக் காட்டு", "navigate_to_page", "crop_library"],
    ["ಬೆಳೆಗಳ ಪಟ್ಟಿಯನ್ನು ತೋರಿಸಿ", "navigate_to_page", "crop_library"],
    ["വിളകളുടെ പട്ടിക കാണിക്കൂ", "navigate_to_page", "crop_library"],
    ["Go to crop recommendation", "open_new_recommendation"],
    ["नई फसल सिफारिश दिखाओ", "open_new_recommendation"],
    ["పంట సిఫార్సు పేజీ తెరవండి", "open_new_recommendation"],
    ["பயிர் பரிந்துரை பக்கத்தைத் திற", "open_new_recommendation"],
    ["ಬೆಳೆ ಶಿಫಾರಸು ಪುಟ ತೆರೆಯಿರಿ", "open_new_recommendation"],
    ["വിള ശുപാർശ പേജ് തുറക്കൂ", "open_new_recommendation"],
    ["Take me home", "navigate_to_page", "home"],
    ["होम पेज खोलो", "navigate_to_page", "home"],
    ["హోమ్ పేజీ తెరవండి", "navigate_to_page", "home"],
    ["முகப்புப் பக்கத்தைத் திற", "navigate_to_page", "home"],
    ["ಮುಖಪುಟ ತೆರೆಯಿರಿ", "navigate_to_page", "home"],
    ["ഹോം പേജ് തുറക്കൂ", "navigate_to_page", "home"],
    ["Show my profile", "navigate_to_page", "profile"],
    ["मेरा प्रोफाइल दिखाइए", "navigate_to_page", "profile"],
    ["నా ప్రొఫైల్ చూపించు", "navigate_to_page", "profile"],
    ["என் சுயவிவரத்தைக் காட்டு", "navigate_to_page", "profile"],
    ["ನನ್ನ ಪ್ರೊಫೈಲ್ ತೋರಿಸಿ", "navigate_to_page", "profile"],
    ["എന്റെ പ്രൊഫൈൽ കാണിക്കൂ", "navigate_to_page", "profile"],
    ["Open the login page", "navigate_to_page", "login"],
    ["साइन इन पेज दिखाओ", "navigate_to_page", "login"],
    ["లాగిన్ పేజీ తెరవండి", "navigate_to_page", "login"],
    ["உள்நுழைவு பக்கத்தைத் திற", "navigate_to_page", "login"],
    ["ಲಾಗಿನ್ ಪುಟ ತೆರೆಯಿರಿ", "navigate_to_page", "login"],
    ["ലോഗിൻ പേജ് തുറക്കൂ", "navigate_to_page", "login"],
  ];

  for (const [transcript, action, page] of cases) {
    assert.deepEqual(
      parseVoiceCommand(transcript),
      page ? { action, page } : { action },
      transcript
    );
  }
});

test("resolves voice destinations to role-aware routes and guest-safe public pages", () => {
  assert.equal(
    resolveVoiceNavigationTarget({ action: "open_dashboard" }, "ADMIN", true),
    "adminDashboard"
  );
  assert.equal(
    resolveVoiceNavigationTarget({ action: "open_dashboard" }, "USER", true),
    "overview"
  );
  assert.equal(
    resolveVoiceNavigationTarget(
      { action: "navigate_to_page", page: "crop_library" },
      "USER",
      true
    ),
    "cropLibrary"
  );
  assert.equal(
    resolveVoiceNavigationTarget(
      { action: "navigate_to_page", page: "crop_library" },
      "USER",
      false
    ),
    "landing"
  );
  assert.equal(
    resolveVoiceNavigationTarget(
      { action: "navigate_to_page", page: "home" },
      "USER",
      false
    ),
    "landing"
  );
  assert.equal(
    resolveVoiceNavigationTarget(
      { action: "navigate_to_page", page: "login" },
      "USER",
      false
    ),
    "login"
  );
});

test("detects mixed-language requests to recommend a crop without losing values", () => {
  assert.deepEqual(
    parseVoiceCommand("ಈ values ಬಳಸಿ recommend a crop: nitrogen 90, phosphorus 42"),
    {
      action: "submit_crop_prediction_with_values",
      values: { N: 90, P: 42 },
    }
  );
  assert.deepEqual(
    parseVoiceCommand(
      "పంటను సూచించండి using nitrogen 90 kg/ha, phosphorus 42 mg/kg, potassium 43, temperature 25 Celsius, humidity 60 percent, soil pH 6.5, rainfall 100 mm"
    ),
    {
      action: "submit_crop_prediction_with_values",
      values: {
        N: 90,
        P: 42,
        K: 43,
        temperature: 25,
        humidity: 60,
        ph: 6.5,
        rainfall: 100,
      },
    }
  );
  assert.deepEqual(
    parseVoiceCommand("Please dashboard kholo and show என் சுயவிவரத்தைக் காட்டு"),
    { action: "open_dashboard" }
  );
});
