import { useEffect, useRef, useState } from "react";
import {
  Bot,
  Leaf,
  Mic,
  Minus,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import "./chatbot.css";
import { API_BASE_URL } from "./api.js";
import { getChatStorageKeys, LEGACY_CHAT_STORAGE_KEYS } from "./chatStorage.js";
import { getDirectVoiceReply, parseVoiceCommand } from "./voiceCommands.js";

const VOICE_LANGUAGES = [
  ["auto", "Auto detect"],
  ["en-IN", "English"],
  ["te-IN", "Telugu"],
  ["hi-IN", "Hindi"],
  ["ta-IN", "Tamil"],
  ["kn-IN", "Kannada"],
  ["ml-IN", "Malayalam"],
  ["bn-IN", "Bengali"],
  ["mr-IN", "Marathi"],
  ["gu-IN", "Gujarati"],
  ["or-IN", "Odia"],
  ["pa-IN", "Punjabi"],
  ["ur-IN", "Urdu"],
  ["ne-IN", "Nepali"],
  ["kok-IN", "Konkani"],
  ["ks-IN", "Kashmiri"],
  ["sd-IN", "Sindhi"],
  ["sa-IN", "Sanskrit"],
  ["sat-IN", "Santali"],
  ["mni-IN", "Manipuri"],
  ["brx-IN", "Bodo"],
  ["mai-IN", "Maithili"],
  ["doi-IN", "Dogri"],
  ["as-IN", "Assamese"],
];
const SARVAM_TTS_CODES = new Set([
  "bn-IN",
  "en-IN",
  "gu-IN",
  "hi-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "od-IN",
  "pa-IN",
  "ta-IN",
  "te-IN",
]);
const SARVAM_PCM_WORKLET_URL = new URL("./sarvamPcmProcessor.js", import.meta.url);

const SUGGESTED_QUESTIONS = [
  { language: "English", question: "What is Fieldwise?" },
  { language: "Telugu", question: "Fieldwise అంటే ఏమిటి?" },
  { language: "Hindi", question: "Fieldwise क्या है?" },
  { language: "Tamil", question: "Fieldwise என்றால் என்ன?" },
  { language: "Kannada", question: "Fieldwise ಎಂದರೆ ಏನು?" },
  { language: "Malayalam", question: "Fieldwise എന്താണ്?" },
  { language: "Bengali", question: "Fieldwise কী?" },
  { language: "Marathi", question: "Fieldwise म्हणजे काय?" },
];

function initialMessages() {
  return [
    {
      id: "welcome",
      role: "assistant",
      text: "Hello! I'm the Fieldwise AI Assistant. I can help with Fieldwise pages, crop recommendations, supported inputs and navigation.",
      language: "en-IN",
      timestamp: Date.now(),
    },
  ];
}

function loadMessages(storageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved) && saved.length) return saved;
  } catch {
    // Use the welcome message when browser storage is unavailable or invalid.
  }
  return initialMessages();
}

function loadConversationId(storageKey) {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function floatSamplesToPcm16(samples, sourceRate) {
  const ratio = sourceRate / 16000;
  const outputLength = Math.floor(samples.length / ratio);
  const pcm = new ArrayBuffer(outputLength * 2);
  const view = new DataView(pcm);
  for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
    const sourcePosition = outputIndex * ratio;
    const lower = Math.floor(sourcePosition);
    const upper = Math.min(lower + 1, samples.length - 1);
    const fraction = sourcePosition - lower;
    const sample =
      samples[lower] * (1 - fraction) + samples[upper] * fraction;
    const normalized = Math.max(-1, Math.min(1, sample));
    view.setInt16(
      outputIndex * 2,
      normalized < 0 ? normalized * 0x8000 : normalized * 0x7fff,
      true
    );
  }
  return pcm;
}

function getRealtimeSocketUrl(languageCode) {
  const url = new URL(`${API_BASE_URL}/voice/realtime`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("language_code", languageCode);
  return url.toString();
}

function getSpeechLanguage(language, text, preferredLanguage = "auto") {
  const rawLanguage = String(language ?? "").toLowerCase();
  const aliases = {
    english: "en",
    telugu: "te",
    hindi: "hi",
    tamil: "ta",
    kannada: "kn",
    malayalam: "ml",
    bengali: "bn",
    marathi: "mr",
  };
  const languageCode = aliases[rawLanguage] || rawLanguage.split(/[-_]/)[0];
  if (languageCode === "unknown") return getSpeechLanguage(null, text, preferredLanguage);
  const normalizedCode = languageCode === "or" ? "od" : languageCode;
  const normalizedLanguage = normalizedCode
    ? `${normalizedCode}-IN`
    : null;
  if (SARVAM_TTS_CODES.has(normalizedLanguage)) return normalizedLanguage;
  if (languageCode && languageCode !== "auto") return null;

  if (/[\u0c00-\u0c7f]/u.test(text)) return "te-IN";
  if (/[\u0b80-\u0bff]/u.test(text)) return "ta-IN";
  if (/[\u0c80-\u0cff]/u.test(text)) return "kn-IN";
  if (/[\u0d00-\u0d7f]/u.test(text)) return "ml-IN";
  if (/[\u0980-\u09ff]/u.test(text)) return "bn-IN";
  if (/[\u0a80-\u0aff]/u.test(text)) return "gu-IN";
  if (/[\u0a00-\u0a7f]/u.test(text)) return "pa-IN";
  if (/[\u0b00-\u0b7f]/u.test(text)) return "od-IN";
  if (/[\u0900-\u097f]/u.test(text)) {
    return preferredLanguage === "mr-IN" ? "mr-IN" : "hi-IN";
  }
  if (preferredLanguage !== "auto") {
    return SARVAM_TTS_CODES.has(preferredLanguage)
      ? preferredLanguage
      : null;
  }
  return "en-IN";
}

export default function FieldwiseChatbot({
  currentPage = "landing",
  authenticated = false,
  authChecking = false,
  currentUserId = null,
  onAgentAction,
}) {
  const storageKeys = getChatStorageKeys(currentUserId);
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState(() => loadMessages(storageKeys.messages));
  const [conversationId, setConversationId] = useState(() => loadConversationId(storageKeys.conversation));
  const [isTyping, setIsTyping] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState("");
  const [voiceMode, setVoiceMode] = useState("");
  const [voiceLanguage, setVoiceLanguage] = useState("auto");
  const [speakingMessageId, setSpeakingMessageId] = useState(null);
  const [speechStatus, setSpeechStatus] = useState("");
  const [partialTranscript, setPartialTranscript] = useState("");
  const messagesEndRef = useRef(null);
  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const audioSourceRef = useRef(null);
  const audioProcessorRef = useRef(null);
  const sarvamSocketRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const recordingTimeoutRef = useRef(null);
  const voiceBusyRef = useRef(false);
  const isRecordingRef = useRef(false);
  const finalTranscriptHandledRef = useRef(false);
  const voiceSessionIdRef = useRef(0);
  const voiceAbortControllerRef = useRef(null);
  const speechAbortControllerRef = useRef(null);
  const speechAudioRef = useRef(null);
  const speechObjectUrlRef = useRef(null);
  const speechBlobsRef = useRef(new Map());

  useEffect(() => {
    try {
      LEGACY_CHAT_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Continue when browser storage is unavailable.
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(storageKeys.messages, JSON.stringify(messages));
      if (conversationId) {
        localStorage.setItem(storageKeys.conversation, conversationId);
      } else {
        localStorage.removeItem(storageKeys.conversation);
      }
    } catch {
      // Chat remains functional when browser storage is unavailable.
    }
  }, [messages, conversationId, storageKeys.conversation, storageKeys.messages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  useEffect(() => {
    return () => {
      voiceSessionIdRef.current += 1;
      voiceAbortControllerRef.current?.abort();
      speechAbortControllerRef.current?.abort();
      speechAudioRef.current?.pause();
      if (speechObjectUrlRef.current) {
        URL.revokeObjectURL(speechObjectUrlRef.current);
      }
      sarvamSocketRef.current?.close(1000, "Assistant unmounted");
      audioProcessorRef.current?.disconnect();
      audioSourceRef.current?.disconnect();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      clearInterval(recordingTimerRef.current);
      clearTimeout(recordingTimeoutRef.current);
      void audioContextRef.current?.close();
    };
  }, []);

  async function sendMessage(question = input) {
    const text = question.trim();
    if (!text || isTyping || voiceBusyRef.current) return;

    const userMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text,
      timestamp: Date.now(),
    };
    setMessages((current) => [...current, userMessage]);
    setInput("");
    setIsTyping(true);

    try {
      const response = await fetch(`${API_BASE_URL}/chat`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          conversation_id: conversationId,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.detail ||
            "The Fieldwise assistant is unavailable. Please try again."
        );
      }

      setConversationId(data.conversation_id);
      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: data.answer,
          language: getSpeechLanguage(data.language, data.answer),
          timestamp: Date.now(),
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: `error-${Date.now()}`,
          role: "assistant",
          text:
            error instanceof Error
              ? error.message
              : "The Fieldwise assistant is unavailable. Please try again.",
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  }

  function recentVoiceHistory() {
    return messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .slice(-4)
      .map((message) => ({
        role: message.role,
        content: message.text.slice(0, 200),
      }));
  }

  function stopSpeaking() {
    speechAbortControllerRef.current?.abort();
    speechAbortControllerRef.current = null;
    speechAudioRef.current?.pause();
    if (speechAudioRef.current) speechAudioRef.current.src = "";
    speechAudioRef.current = null;
    if (speechObjectUrlRef.current) {
      URL.revokeObjectURL(speechObjectUrlRef.current);
      speechObjectUrlRef.current = null;
    }
    setSpeakingMessageId(null);
    setSpeechStatus("");
  }

  function cacheSpeechBlob(messageId, blob) {
    speechBlobsRef.current.delete(messageId);
    speechBlobsRef.current.set(messageId, blob);
    if (speechBlobsRef.current.size > 8) {
      const oldestMessageId = speechBlobsRef.current.keys().next().value;
      speechBlobsRef.current.delete(oldestMessageId);
    }
  }

  function completeSpeechPlayback(audio) {
    if (speechAudioRef.current !== audio) return;
    speechAudioRef.current = null;
    if (speechObjectUrlRef.current) {
      URL.revokeObjectURL(speechObjectUrlRef.current);
      speechObjectUrlRef.current = null;
    }
    speechAbortControllerRef.current = null;
    setSpeakingMessageId(null);
    setSpeechStatus("");
  }

  async function playSpeechBlob(blob, messageId, controller) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    speechAudioRef.current = audio;
    speechObjectUrlRef.current = url;
    audio.onended = () => completeSpeechPlayback(audio);
    audio.onerror = () => {
      if (speechAudioRef.current === audio) {
        setVoiceError("Sarvam audio could not be played. Try reading the response again.");
        completeSpeechPlayback(audio);
      }
    };
    setSpeakingMessageId(messageId);
    try {
      await audio.play();
      if (!controller.signal.aborted && speechAudioRef.current === audio) {
        setSpeechStatus("speaking");
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error?.name === "NotAllowedError") {
        speechAudioRef.current = null;
        audio.src = "";
        URL.revokeObjectURL(url);
        speechObjectUrlRef.current = null;
        speechAbortControllerRef.current = null;
        setSpeakingMessageId(null);
        setSpeechStatus("ready");
        setVoiceError("Speech is ready. Tap Read aloud to start playback.");
        return;
      }
      throw error;
    }
  }

  async function readSarvamStream(response, messageId, controller) {
    const mimeType = response.headers.get("content-type") || "audio/mpeg";
    if (
      !response.body?.getReader ||
      typeof MediaSource === "undefined" ||
      !MediaSource.isTypeSupported(mimeType)
    ) {
      const blob = await response.blob();
      cacheSpeechBlob(messageId, blob);
      await playSpeechBlob(blob, messageId, controller);
      return;
    }

    const reader = response.body.getReader();
    const mediaSource = new MediaSource();
    const url = URL.createObjectURL(mediaSource);
    const audio = new Audio(url);
    speechAudioRef.current = audio;
    speechObjectUrlRef.current = url;
    audio.onended = () => completeSpeechPlayback(audio);
    audio.onerror = () => {
      if (speechAudioRef.current === audio) {
        setVoiceError("Sarvam audio could not be played. Try reading the response again.");
        completeSpeechPlayback(audio);
      }
    };
    const chunks = [];
    let playbackBlocked = false;
    let playbackStarted = false;

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Audio stream did not open.")), 5000);
        mediaSource.addEventListener("sourceopen", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        mediaSource.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("Sarvam audio stream could not be opened."));
        }, { once: true });
      });
      const sourceBuffer = mediaSource.addSourceBuffer(mimeType);
      while (true) {
        if (controller.signal.aborted) throw new DOMException("Speech cancelled.", "AbortError");
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value.slice());
        await new Promise((resolve, reject) => {
          const onUpdate = () => {
            sourceBuffer.removeEventListener("error", onError);
            resolve();
          };
          const onError = () => {
            sourceBuffer.removeEventListener("updateend", onUpdate);
            reject(new Error("Sarvam audio could not be decoded."));
          };
          sourceBuffer.addEventListener("updateend", onUpdate, { once: true });
          sourceBuffer.addEventListener("error", onError, { once: true });
          sourceBuffer.appendBuffer(value);
        });
        if (!playbackStarted && !playbackBlocked) {
          try {
            await audio.play();
            playbackStarted = true;
            setSpeechStatus("speaking");
          } catch (error) {
            if (error?.name !== "NotAllowedError") throw error;
            playbackBlocked = true;
          }
        }
      }
      if (mediaSource.readyState === "open") mediaSource.endOfStream();
      if (!chunks.length) throw new Error("Sarvam returned an empty audio stream.");
      const blob = new Blob(chunks, { type: mimeType });
      cacheSpeechBlob(messageId, blob);
      if (playbackBlocked && !playbackStarted) {
        audio.src = "";
        URL.revokeObjectURL(url);
        speechAudioRef.current = null;
        speechObjectUrlRef.current = null;
        speechAbortControllerRef.current = null;
        setSpeakingMessageId(null);
        setSpeechStatus("ready");
        setVoiceError("Speech is ready. Tap Read aloud to start playback.");
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      audio.pause();
      audio.src = "";
      URL.revokeObjectURL(url);
      speechAudioRef.current = null;
      speechObjectUrlRef.current = null;
      if (error?.name === "AbortError") throw error;
      throw error;
    }
  }

  async function speakSarvamMessage(message) {
    stopSpeaking();
    const languageCode = getSpeechLanguage(
      message.language,
      message.text,
      voiceLanguage
    );
    if (!languageCode) {
      setVoiceError("Sarvam speech playback is unavailable for this detected language.");
      return;
    }
    if (message.text.length > 3500) {
      setVoiceError("This response is too long for Sarvam speech playback.");
      return;
    }

    setVoiceError("");
    const controller = new AbortController();
    speechAbortControllerRef.current = controller;
    setSpeakingMessageId(message.id);
    setSpeechStatus("preparing");
    try {
      const cachedBlob = speechBlobsRef.current.get(message.id);
      if (cachedBlob) {
        await playSpeechBlob(cachedBlob, message.id, controller);
        return;
      }
      const response = await fetch(`${API_BASE_URL}/voice/speak`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: message.text, language_code: languageCode }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.detail || "Sarvam speech generation failed.");
      }
      await readSarvamStream(response, message.id, controller);
    } catch (error) {
      if (!controller.signal.aborted) {
        setVoiceError(
          error instanceof Error
            ? error.message
            : "Sarvam speech generation failed. Please retry."
        );
        setSpeakingMessageId(null);
        setSpeechStatus("");
        speechAbortControllerRef.current = null;
      }
    }
  }

  function toggleSpeaking(message) {
    if (
      speakingMessageId === message.id &&
      ["preparing", "speaking"].includes(speechStatus)
    ) {
      stopSpeaking();
      return;
    }
    void speakSarvamMessage(message);
  }

  function looksLikeAgentActionRequest(transcript) {
    const actionVerb =
      /\b(open|show|go to|navigate|take me|fill|enter|submit|predict|run)\b/i.test(transcript) ||
      /(తెరవు|తెరవండి|చూపించు|వెళ్ళు|నమోదు చేయి|నింపు)/u.test(transcript) ||
      /(खोलो|खोलिए|दिखाओ|ले चलो|भरें|दर्ज करें|चलाओ)/u.test(transcript);
    const websiteTarget =
      /\b(dashboard|history|analytics|crop library|recommendation form|new recommendation|page)\b/i.test(transcript) ||
      /(డ్యాష్‌బోర్డ్|డాష్‌బోర్డ్|చరిత్ర|పేజీ|पेज|डैशबोर्ड|इतिहास)/u.test(transcript);
    const formCommand = /\b(fill|enter|submit|predict|run)\b/i.test(transcript);
    return formCommand || (actionVerb && websiteTarget);
  }

  function isAgricultureIntelligenceRequest(transcript) {
    return [
      /\b(crop|soil|fertili[sz]er|nutrient|irrigat|pest|disease|yield|plant|harvest|seed|cultivat|growing season|weather|rainfall|recommendation)\b/i,
      /(పంట|నేల|ఎరువు|పోషక|నీటిపారుదల|తెగులు|వ్యాధి|దిగుబడి|విత్తన|వాతావరణం|వర్షపాతం)/u,
      /(फसल|मिट्टी|उर्वरक|खाद|पोषक|सिंचाई|कीट|रोग|उपज|बीज|मौसम|वर्षा)/u,
      /(பயிர்|மண்|உரம்|ஊட்டச்சத்து|நீர்ப்பாசனம்|பூச்சி|நோய்|விளைச்சல்|விதை|வானிலை|மழை)/u,
      /(ಬೆಳೆ|ಮಣ್ಣು|ಗೊಬ್ಬರ|ಪೋಷಕಾಂಶ|ನೀರಾವರಿ|ಕೀಟ|ರೋಗ|ಇಳುವರಿ|ಬೀಜ|ಹವಾಮಾನ|ಮಳೆ)/u,
      /(വിള|മണ്ണ്|വളം|പോഷകം|ജലസേചനം|കീടം|രോഗം|വിളവ്|വിത്ത്|കാലാവസ്ഥ|മഴ)/u,
      /(ফসল|মাটি|সার|পুষ্টি|সেচ|পোকা|রোগ|ফলন|বীজ|আবহাওয়া|বৃষ্টি)/u,
      /(पीक|माती|खत|पोषक|सिंचन|कीड|रोग|उत्पन्न|बियाणे|हवामान|पाऊस)/u,
    ].some((pattern) => pattern.test(transcript));
  }

  async function requestVoiceAgent(endpoint, body, controller) {
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30000);
    try {
      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || "The voice agent is unavailable.");
      }
      if (
        typeof data.answer !== "string" ||
        (endpoint !== "/chat" && typeof data.action !== "string")
      ) {
        throw new Error("The voice agent returned an incomplete response. Please try again.");
      }
      return data;
    } catch (error) {
      if (timedOut) {
        const timeoutError = new Error("Voice request timed out. Please try again.");
        timeoutError.name = "TimeoutError";
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function applyAgentResponse(
    data,
    transcript,
    sessionId,
    controller,
    directAction = null,
    includeUserMessage = false,
    languageCode = null
  ) {
    if (sessionId !== voiceSessionIdRef.current || controller.signal.aborted) return;
    const actionData = directAction || data;
    const completeValues =
      actionData.values &&
      ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"].every(
        (key) => actionData.values[key] !== null && actionData.values[key] !== undefined
      );
    const confirmationRequired =
      [
        "fill_recommendation_form",
        "validate_crop_parameters",
        "request_user_confirmation",
        "submit_crop_prediction",
      ].includes(actionData.action) && completeValues;
    const actionResult = onAgentAction
      ? await onAgentAction({
          ...actionData,
          signal: controller.signal,
          action:
            actionData.action === "submit_crop_prediction"
              ? "request_user_confirmation"
              : actionData.action,
        })
      : { ok: true };
    if (sessionId !== voiceSessionIdRef.current || controller.signal.aborted) return;

    if (data.conversation_id) setConversationId(data.conversation_id);
    const reply = directAction
      ? getDirectVoiceReply(directAction.action, actionResult, transcript)
      : actionResult?.ok === false
        ? actionResult.message
        : data.answer;
    const responseMessage = {
      id: `agent-${Date.now()}`,
      role: "assistant",
      text: reply,
      language: getSpeechLanguage(data.language || languageCode, reply),
      values: actionData.values,
      missing_parameters:
        actionResult?.missing_parameters ?? actionData.missing_parameters,
      requires_confirmation:
        confirmationRequired && actionResult?.ok !== false,
      timestamp: Date.now(),
    };
    setMessages((current) => [
      ...current,
      ...(includeUserMessage
        ? [{
            id: `voice-${Date.now()}`,
            role: "user",
            text: transcript,
            timestamp: Date.now(),
          }]
        : []),
      responseMessage,
    ]);
    void speakSarvamMessage(responseMessage);
  }

  async function finishVoiceRequest(sessionId, request, languageCode = null) {
    const controller = new AbortController();
    voiceAbortControllerRef.current = controller;
    setIsProcessingVoice(true);
    setIsTyping(true);
    try {
      const { transcript, endpoint, body, directAction } = request;
      if (directAction) {
        const result = onAgentAction
          ? await onAgentAction({ ...directAction, signal: controller.signal })
          : { ok: true };
        if (sessionId !== voiceSessionIdRef.current || controller.signal.aborted) return;
        const completeValues =
          directAction.values &&
          ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"].every(
            (key) =>
              directAction.values[key] !== null &&
              directAction.values[key] !== undefined
          );
        const responseMessage = {
          id: `agent-${Date.now()}`,
          role: "assistant",
          text: getDirectVoiceReply(directAction.action, result, transcript),
          language: getSpeechLanguage(languageCode, transcript),
          values: directAction.values,
          missing_parameters: result?.missing_parameters,
          requires_confirmation:
            directAction.action === "fill_recommendation_form" &&
            completeValues &&
            result?.ok !== false,
          timestamp: Date.now(),
        };
        setMessages((current) => [
          ...current,
          responseMessage,
        ]);
        void speakSarvamMessage(responseMessage);
      } else {
        const data = await requestVoiceAgent(endpoint, body, controller);
        if (endpoint === "/chat") {
          if (sessionId !== voiceSessionIdRef.current || controller.signal.aborted) return;
          if (data.conversation_id) setConversationId(data.conversation_id);
          const responseMessage = {
            id: `agent-${Date.now()}`,
            role: "assistant",
            text: data.answer,
            language: getSpeechLanguage(languageCode, data.answer),
            timestamp: Date.now(),
          };
          setMessages((current) => [
            ...current,
            ...(request.includeUserMessage
              ? [{
                  id: `voice-${Date.now()}`,
                  role: "user",
                  text: transcript,
                  timestamp: Date.now(),
                }]
              : []),
            responseMessage,
          ]);
          void speakSarvamMessage(responseMessage);
          return;
        }
        const recognizedTranscript = String(data.transcript || transcript || "").trim();
        if (!recognizedTranscript) {
          throw new Error("No speech was recognized. Please try again.");
        }
        await applyAgentResponse(
          data,
          recognizedTranscript,
          sessionId,
          controller,
          null,
          Boolean(request.includeUserMessage),
          languageCode
        );
      }
    } catch (error) {
      if (
        sessionId !== voiceSessionIdRef.current ||
        (controller.signal.aborted && error?.name !== "TimeoutError")
      ) {
        return;
      }
      setVoiceError(error instanceof Error ? error.message : "Voice command failed.");
      setMessages((current) => [
        ...current,
        {
          id: `voice-error-${Date.now()}`,
          role: "assistant",
          text: error instanceof Error ? error.message : "Voice command failed.",
          timestamp: Date.now(),
        },
      ]);
    } finally {
      if (voiceAbortControllerRef.current === controller) {
        voiceAbortControllerRef.current = null;
      }
      if (sessionId === voiceSessionIdRef.current) {
        voiceBusyRef.current = false;
        setIsTyping(false);
        setIsProcessingVoice(false);
        setVoiceMode("");
        setRecordingSeconds(0);
      }
    }
  }

  async function processRecognizedTranscript(transcript, sessionId, languageCode) {
    const text = transcript.trim();
    if (!text || sessionId !== voiceSessionIdRef.current) return;
    setMessages((current) => [
      ...current,
      {
        id: `voice-${Date.now()}`,
        role: "user",
        text,
        timestamp: Date.now(),
      },
    ]);
    const directAction = parseVoiceCommand(text);
    if (directAction) {
      await finishVoiceRequest(
        sessionId,
        { transcript: text, directAction },
        languageCode
      );
      return;
    }
    const needsActionAgent =
      looksLikeAgentActionRequest(text) ||
      isAgricultureIntelligenceRequest(text);
    await finishVoiceRequest(
      sessionId,
      needsActionAgent
        ? {
            transcript: text,
            endpoint: "/gemini/agent",
            body: {
              message: text,
              conversation_id: conversationId,
              history: recentVoiceHistory(),
              current_page: currentPage,
              authenticated,
            },
          }
        : {
            transcript: text,
            endpoint: "/chat",
            body: { message: text, conversation_id: conversationId },
          },
      languageCode
    );
  }

  async function confirmPrediction(message) {
    if (!onAgentAction || isTyping || !message.requires_confirmation) return;
    setIsTyping(true);
    try {
      const result = await onAgentAction({ action: "submit_crop_prediction" });
      setMessages((current) =>
        current.map((item) =>
          item.id === message.id
            ? {
                ...item,
                text: result?.ok === false
                  ? result.message
                  : "Prediction submitted. View the recommendation on the page.",
                requires_confirmation: result?.ok === false,
              }
            : item
        )
      );
    } finally {
      setIsTyping(false);
    }
  }

  function startRecordingTimer(sessionId) {
    clearInterval(recordingTimerRef.current);
    setRecordingSeconds(0);
    recordingTimerRef.current = setInterval(() => {
      if (sessionId === voiceSessionIdRef.current) {
        setRecordingSeconds((seconds) => seconds + 1);
      }
    }, 1000);
  }

  function stopAudioCapture(sendEnd = false) {
    clearInterval(recordingTimerRef.current);
    clearTimeout(recordingTimeoutRef.current);
    isRecordingRef.current = false;
    const socket = sarvamSocketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      if (sendEnd) socket.send(JSON.stringify({ event: "end" }));
      socket.close(1000, "Voice turn complete");
    }
    sarvamSocketRef.current = null;
    if (audioProcessorRef.current) {
      audioProcessorRef.current.port.onmessage = null;
      audioProcessorRef.current.disconnect();
      audioProcessorRef.current.port.close();
      audioProcessorRef.current = null;
    }
    audioSourceRef.current?.disconnect();
    audioSourceRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      void audioContextRef.current.close();
    }
    audioContextRef.current = null;
  }

  function handleSarvamRealtimeMessage(event, sessionId) {
    if (sessionId !== voiceSessionIdRef.current) return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.event === "transcript.partial") {
      setPartialTranscript(String(message.text ?? ""));
      return;
    }
    if (message.event === "transcript.final") {
      if (finalTranscriptHandledRef.current) return;
      finalTranscriptHandledRef.current = true;
      clearTimeout(recordingTimeoutRef.current);
      setPartialTranscript("");
      setIsRecording(false);
      setIsProcessingVoice(true);
      setVoiceMode("processing");
      stopAudioCapture(true);
      const transcript = String(message.text ?? "").trim();
      if (!transcript) {
        voiceBusyRef.current = false;
        setIsProcessingVoice(false);
        setVoiceMode("");
        setVoiceError("Sarvam did not detect speech. Please try again.");
        return;
      }
      const languageCode =
        String(message.language ?? message.language_code ?? "").trim() ||
        (voiceLanguage === "auto" ? null : voiceLanguage);
      void processRecognizedTranscript(transcript, sessionId, languageCode);
      return;
    }
    if (message.event === "error") {
      finalTranscriptHandledRef.current = true;
      stopAudioCapture(false);
      voiceBusyRef.current = false;
      setIsRecording(false);
      setIsProcessingVoice(false);
      setVoiceMode("");
      setPartialTranscript("");
      setVoiceError(
        message.message ||
          "Sarvam speech recognition failed. Check your connection and retry."
      );
    }
  }

  function connectSarvamSocket(sessionId) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(getRealtimeSocketUrl(voiceLanguage));
      sarvamSocketRef.current = socket;
      socket.binaryType = "arraybuffer";
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        reject(new Error("Timed out connecting to Sarvam speech recognition."));
      }, 10000);
      socket.onmessage = (event) => handleSarvamRealtimeMessage(event, sessionId);
      socket.onopen = () => {
        if (sessionId !== voiceSessionIdRef.current) {
          socket.close();
          return;
        }
        settled = true;
        clearTimeout(timeout);
        resolve(socket);
      };
      socket.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(new Error("Could not connect to Sarvam. Check the network and retry."));
      };
      socket.onclose = () => {
        clearTimeout(timeout);
        if (!settled) {
          settled = true;
          reject(new Error("Sarvam speech connection closed before it started."));
          return;
        }
        if (
          sessionId === voiceSessionIdRef.current &&
          !finalTranscriptHandledRef.current &&
          voiceBusyRef.current
        ) {
          stopAudioCapture(false);
          voiceBusyRef.current = false;
          setIsRecording(false);
          setIsProcessingVoice(false);
          setVoiceMode("");
          setVoiceError("Sarvam disconnected before returning a transcript. Please retry.");
        }
      };
    });
  }

  function cancelVoiceSession() {
    const hadVoiceSession = voiceBusyRef.current;
    stopSpeaking();
    voiceSessionIdRef.current += 1;
    voiceBusyRef.current = false;
    voiceAbortControllerRef.current?.abort();
    voiceAbortControllerRef.current = null;
    stopAudioCapture(true);
    setIsRecording(false);
    setIsProcessingVoice(false);
    if (hadVoiceSession) setIsTyping(false);
    setRecordingSeconds(0);
    setPartialTranscript("");
    setVoiceMode("");
    setVoiceError("");
  }

  async function startRecording() {
    if (voiceBusyRef.current || isTyping) return;
    stopSpeaking();
    const sessionId = ++voiceSessionIdRef.current;
    voiceBusyRef.current = true;
    finalTranscriptHandledRef.current = false;
    isRecordingRef.current = false;
    setVoiceError("");
    setVoiceMode("connecting");
    setIsProcessingVoice(true);
    setPartialTranscript("");
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices?.getUserMedia || !AudioContextConstructor) {
      voiceBusyRef.current = false;
      setIsProcessingVoice(false);
      setVoiceMode("");
      setVoiceError("Live Sarvam voice is not supported in this browser.");
      return;
    }

    let audioContext;
    let pendingStream = null;
    try {
      audioContext = new AudioContextConstructor();
      audioContextRef.current = audioContext;
      await audioContext.resume();
      const [stream, socket] = await Promise.all([
        navigator.mediaDevices
          .getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          })
          .then((openedStream) => {
            if (sessionId !== voiceSessionIdRef.current) {
              openedStream.getTracks().forEach((track) => track.stop());
              throw new DOMException("Voice command cancelled.", "AbortError");
            }
            pendingStream = openedStream;
            return openedStream;
          }),
        connectSarvamSocket(sessionId),
      ]);
      if (sessionId !== voiceSessionIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        pendingStream = null;
        socket.close(1000, "Voice command cancelled");
        return;
      }
      streamRef.current = stream;
      const source = audioContext.createMediaStreamSource(stream);
      audioSourceRef.current = source;

      let processor;
      if (audioContext.audioWorklet && typeof AudioWorkletNode !== "undefined") {
        try {
          await audioContext.audioWorklet.addModule(SARVAM_PCM_WORKLET_URL);
          processor = new AudioWorkletNode(audioContext, "fieldwise-sarvam-pcm", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            channelCount: 1,
          });
          processor.port.onmessage = (event) => {
            if (sessionId !== voiceSessionIdRef.current) return;
            if (event.data?.type === "audio") {
              if (
                isRecordingRef.current &&
                socket.readyState === WebSocket.OPEN
              ) {
                socket.send(event.data.buffer);
              }
            } else if (event.data?.type === "flushed") {
              if (socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ event: "speech_end" }));
              }
            }
          };
        } catch {
          processor = null;
        }
      }
      if (!processor) {
        processor = audioContext.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          event.outputBuffer.getChannelData(0).fill(0);
          if (
            sessionId !== voiceSessionIdRef.current ||
            !isRecordingRef.current ||
            socket.readyState !== WebSocket.OPEN
          ) {
            return;
          }
          socket.send(
            floatSamplesToPcm16(
              event.inputBuffer.getChannelData(0),
              audioContext.sampleRate
            )
          );
        };
      }
      audioProcessorRef.current = processor;
      source.connect(processor);
      processor.connect(audioContext.destination);
      if (socket.readyState !== WebSocket.OPEN) {
        throw new Error("Sarvam speech connection closed before recording started.");
      }
      socket.send(JSON.stringify({ event: "speech_start" }));
      isRecordingRef.current = true;
      setIsRecording(true);
      setIsProcessingVoice(false);
      setVoiceMode("sarvam");
      startRecordingTimer(sessionId);
      recordingTimeoutRef.current = setTimeout(() => {
        if (sessionId === voiceSessionIdRef.current) stopRecording();
      }, 28000);
    } catch (error) {
      pendingStream?.getTracks().forEach((track) => track.stop());
      stopAudioCapture(true);
      if (sessionId !== voiceSessionIdRef.current) return;
      voiceBusyRef.current = false;
      setIsRecording(false);
      setIsProcessingVoice(false);
      setVoiceMode("");
      setVoiceError(
        error?.name === "NotAllowedError"
          ? "Microphone permission was denied. Allow it in browser settings."
          : error?.name === "NotFoundError"
            ? "No microphone was found. Connect a microphone and try again."
            : error instanceof Error
              ? error.message
              : "Could not start Sarvam voice. Check microphone permissions and retry."
      );
    }
  }

  function stopRecording() {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    clearInterval(recordingTimerRef.current);
    clearTimeout(recordingTimeoutRef.current);
    setIsRecording(false);
    setIsProcessingVoice(true);
    setVoiceMode("processing");
    recordingTimeoutRef.current = setTimeout(() => {
      if (finalTranscriptHandledRef.current) return;
      finalTranscriptHandledRef.current = true;
      stopAudioCapture(true);
      voiceBusyRef.current = false;
      setIsProcessingVoice(false);
      setVoiceMode("");
      setVoiceError("Sarvam did not return a transcript in time. Please retry.");
    }, 10000);

    audioSourceRef.current?.disconnect();
    if (audioProcessorRef.current?.port) {
      audioProcessorRef.current.port.postMessage({ type: "flush" });
    } else if (sarvamSocketRef.current?.readyState === WebSocket.OPEN) {
      sarvamSocketRef.current.send(JSON.stringify({ event: "speech_end" }));
    }
  }

  function clearHistory() {
    cancelVoiceSession();
    const welcome = initialMessages();
    setMessages(welcome);
    setConversationId(null);
  }

  const isVoiceActive = isRecording || isProcessingVoice;

  if (!isOpen) {
    return (
      <button
        className="fieldwise-chat-toggle glow-button"
        type="button"
        aria-label="Open Fieldwise AI Assistant"
        onClick={() => {
          setIsOpen(true);
          setIsMinimized(false);
        }}
      >
        <Bot size={24} aria-hidden="true" />
        <span>Ask Fieldwise AI</span>
      </button>
    );
  }

  return (
    <section
      className={`fieldwise-chat-panel glow-frame ${isMinimized ? "is-minimized" : ""}`}
      aria-label="Fieldwise AI Assistant"
    >
      <header className="fieldwise-chat-header">
        <div className="fieldwise-chat-title">
          <span><Leaf size={18} aria-hidden="true" /></span>
          <div><b>Fieldwise AI Assistant</b><small>Sarvam multilingual voice</small></div>
        </div>
        <div className="fieldwise-chat-controls">
          <button type="button" aria-label="Clear chat history" title="Clear chat history" onClick={clearHistory}>
            <RotateCcw size={16} aria-hidden="true" />
          </button>
          <button type="button" aria-label={isMinimized ? "Expand chat" : "Minimize chat"} onClick={() => setIsMinimized((current) => !current)}>
            <Minus size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Close chat"
            onClick={() => {
              cancelVoiceSession();
              setIsOpen(false);
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      {!isMinimized && (
        <>
          <div className="fieldwise-chat-messages" aria-live="polite">
            {messages.map((message) => (
              <article key={message.id} className={`fieldwise-chat-message ${message.role}`}>
                <p>{message.text}</p>
                {message.role === "assistant" &&
                  (
                    <button
                      type="button"
                      className="fieldwise-chat-speak"
                      aria-label={
                        speakingMessageId === message.id &&
                        ["preparing", "speaking"].includes(speechStatus)
                          ? "Stop speaking response"
                          : "Read response aloud"
                      }
                      onClick={() => toggleSpeaking(message)}
                    >
                      {speakingMessageId === message.id &&
                      ["preparing", "speaking"].includes(speechStatus) ? (
                        <VolumeX size={13} aria-hidden="true" />
                      ) : (
                        <Volume2 size={13} aria-hidden="true" />
                      )}
                      {speakingMessageId === message.id &&
                      ["preparing", "speaking"].includes(speechStatus)
                        ? "Stop"
                        : "Read aloud"}
                    </button>
                  )}
                {message.values && (
                  <div className="fieldwise-chat-values">
                    {Object.entries(message.values).map(([key, value]) => (
                      <span key={key}><b>{key}</b>{value ?? "Missing"}</span>
                    ))}
                  </div>
                )}
                {message.requires_confirmation && (
                  <button
                    type="button"
                    className="fieldwise-chat-confirm"
                    disabled={isTyping}
                    onClick={() => confirmPrediction(message)}
                  >
                    Confirm values & predict
                  </button>
                )}
                <time dateTime={new Date(message.timestamp).toISOString()}>
                  {formatTime(message.timestamp)}
                </time>
              </article>
            ))}
            {isTyping && (
              <article className="fieldwise-chat-message assistant typing" aria-label="Fieldwise AI Assistant is typing">
                <span /><span /><span />
              </article>
            )}
            <div ref={messagesEndRef} />
          </div>

          {messages.length <= 1 && (
            <div className="fieldwise-chat-suggestions">
              <small>Suggested questions · 8 languages</small>
              {SUGGESTED_QUESTIONS.map(({ language, question }) => (
                <button key={language} type="button" onClick={() => sendMessage(question)}>
                  {language}: {question}
                </button>
              ))}
            </div>
          )}

          <form
            className="fieldwise-chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              sendMessage();
            }}
          >
            <label htmlFor="fieldwise-chat-input" className="sr-only">Ask Fieldwise AI Assistant</label>
            <input
              id="fieldwise-chat-input"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Ask in your language…"
              maxLength={1000}
              disabled={isTyping || isVoiceActive}
            />
            <label htmlFor="fieldwise-voice-language" className="sr-only">
              Voice recognition language
            </label>
            <select
              id="fieldwise-voice-language"
              className="fieldwise-chat-language"
              value={voiceLanguage}
              onChange={(event) => setVoiceLanguage(event.target.value)}
              disabled={isTyping || isVoiceActive}
            >
              {VOICE_LANGUAGES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <button
              type="button"
              className={isVoiceActive ? "fieldwise-chat-mic recording" : "fieldwise-chat-mic"}
              aria-label={
                isRecording
                  ? "Stop listening"
                  : isProcessingVoice
                    ? "Cancel voice processing"
                    : "Start voice command"
              }
              disabled={isTyping && !isProcessingVoice}
              onClick={
                isRecording
                  ? stopRecording
                  : isProcessingVoice
                    ? cancelVoiceSession
                    : startRecording
              }
            >
              {isVoiceActive ? <Square size={17} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
            </button>
            <button type="submit" aria-label="Send message" disabled={!input.trim() || isTyping || isVoiceActive}>
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
          {(isVoiceActive || voiceError || speechStatus) && (
            <div className="fieldwise-chat-voice-status" role="status">
              {isRecording && (
                <span>
                  <i />
                  {`Listening with Sarvam · tap stop (${recordingSeconds}s)`}
                </span>
              )}
              {partialTranscript && <span>{partialTranscript}</span>}
              {isProcessingVoice && (
                <span>
                  {voiceMode === "connecting"
                    ? "Connecting to Sarvam…"
                    : voiceMode === "processing"
                      ? "Finalizing Sarvam transcript…"
                      : "Processing voice…"}
                </span>
              )}
              {speechStatus === "preparing" && <span>Generating Sarvam speech…</span>}
              {speechStatus === "speaking" && <span>Speaking with Sarvam…</span>}
              {speechStatus === "ready" && <span>Speech ready · tap Read aloud to play.</span>}
              {voiceError && <span className="error">{voiceError}</span>}
              {isVoiceActive && (
                <button type="button" onClick={cancelVoiceSession}>Cancel</button>
              )}
              {speechStatus === "preparing" || speechStatus === "speaking" ? (
                <button type="button" onClick={stopSpeaking}>Stop speaking</button>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}
