import { useEffect, useRef, useState } from "react";
import {
  Bot,
  Leaf,
  Mic,
  Minus,
  RotateCcw,
  Send,
  Square,
  X,
} from "lucide-react";
import "./chatbot.css";

const CHAT_API_URL =
  import.meta.env.VITE_API_URL || "http://localhost:8000/api";
const STORAGE_KEY = "fieldwise-chat-history";
const CONVERSATION_KEY = "fieldwise-chat-conversation";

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

function createConversationId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `fieldwise-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function initialMessages() {
  return [
    {
      id: "welcome",
      role: "assistant",
      text: "Hello! I'm the Fieldwise AI Assistant. I can help with Fieldwise pages, crop recommendations, supported inputs and navigation.",
      timestamp: Date.now(),
    },
  ];
}

function loadMessages() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved) && saved.length) return saved;
  } catch {
    // Use the welcome message when browser storage is unavailable or invalid.
  }
  return initialMessages();
}

function loadConversationId() {
  try {
    return localStorage.getItem(CONVERSATION_KEY) || createConversationId();
  } catch {
    return createConversationId();
  }
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function FieldwiseChatbot({
  currentPage = "landing",
  authenticated = false,
  authChecking = false,
  onAgentAction,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState(loadMessages);
  const [conversationId, setConversationId] = useState(loadConversationId);
  const [isTyping, setIsTyping] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState("");
  const messagesEndRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const discardRecordingRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
      localStorage.setItem(CONVERSATION_KEY, conversationId);
    } catch {
      // Chat remains functional when browser storage is unavailable.
    }
  }, [messages, conversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      clearInterval(recordingTimerRef.current);
    };
  }, []);

  async function sendMessage(question = input) {
    const text = question.trim();
    if (!text || isTyping) return;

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
      const response = await fetch(`${CHAT_API_URL}/chat`, {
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

  async function sendVoiceAgentMessage(audioBase64, mimeType) {
    if (!audioBase64 || isTyping) return;
    setIsTyping(true);
    try {
      const response = await fetch(`${CHAT_API_URL}/gemini/voice-agent`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audio_base64: audioBase64,
          mime_type: mimeType,
          conversation_id: conversationId,
          history: messages
            .filter((message) => message.role === "user" || message.role === "assistant")
            .slice(-4)
            .map((message) => ({
              role: message.role,
              content: message.text.slice(0, 400),
            })),
          current_page: currentPage,
          authenticated,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "The voice agent is unavailable.");
      const transcript = String(data.transcript || "").trim();
      if (!transcript) throw new Error("No speech was recognized. Please try again.");
      setConversationId(data.conversation_id);
      const cropActions = [
        "fill_recommendation_form",
        "validate_crop_parameters",
        "request_user_confirmation",
        "submit_crop_prediction",
      ];
      const completeValues =
        data.values &&
        ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"].every(
          (key) => data.values[key] !== null && data.values[key] !== undefined
        );
      const confirmationRequired =
        cropActions.includes(data.action) && completeValues;
      const actionResult = onAgentAction
        ? await onAgentAction({
            ...data,
            action:
              data.action === "submit_crop_prediction"
                ? "request_user_confirmation"
                : data.action,
          })
        : { ok: true };
      setMessages((current) => [
        ...current,
        {
          id: `voice-${Date.now()}`,
          role: "user",
          text: transcript,
          timestamp: Date.now(),
        },
        {
          id: `agent-${Date.now()}`,
          role: "assistant",
          text: actionResult?.ok === false
            ? actionResult.message
            : data.answer,
          values: data.values,
          missing_parameters: data.missing_parameters,
          requires_confirmation:
            confirmationRequired && actionResult?.ok !== false,
          timestamp: Date.now(),
        },
      ]);
    } catch (error) {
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
      setIsTyping(false);
    }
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

    function stopTracks() {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    function cancelRecording() {
      discardRecordingRef.current = true;
      if (mediaRecorderRef.current?.state !== "inactive") {
        mediaRecorderRef.current?.stop();
      }
      stopTracks();
      clearInterval(recordingTimerRef.current);
      setIsRecording(false);
      setRecordingSeconds(0);
    }

    async function startRecording() {
      setVoiceError("");
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setVoiceError("Voice recording is not supported in this browser.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        const preferredType = [
          "audio/webm;codecs=opus",
          "audio/webm",
          "audio/mp4",
          "audio/ogg",
        ].find((type) => MediaRecorder.isTypeSupported(type));
        const recorder = preferredType
          ? new MediaRecorder(stream, { mimeType: preferredType })
          : new MediaRecorder(stream);
        chunksRef.current = [];
        discardRecordingRef.current = false;
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunksRef.current.push(event.data);
        };
        recorder.onstop = async () => {
          stopTracks();
          clearInterval(recordingTimerRef.current);
          setIsRecording(false);
          setRecordingSeconds(0);
          const blob = new Blob(chunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          if (discardRecordingRef.current) {
            discardRecordingRef.current = false;
            chunksRef.current = [];
            return;
          }
          if (!blob.size) return;
          setIsProcessingVoice(true);
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () => reject(new Error("Could not read the recording."));
              reader.readAsDataURL(blob);
            });
            await sendVoiceAgentMessage(
              dataUrl.split(",")[1],
              blob.type.split(";")[0]
            );
          } catch (error) {
            setVoiceError(error instanceof Error ? error.message : "Voice recognition failed.");
          } finally {
            setIsProcessingVoice(false);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        setRecordingSeconds(0);
        recordingTimerRef.current = setInterval(
          () => setRecordingSeconds((seconds) => seconds + 1),
          1000
        );
      } catch (error) {
        setVoiceError(
          error?.name === "NotAllowedError"
            ? "Microphone permission was denied. Allow it in browser settings."
            : "Could not start the microphone. Check your device and try again."
        );
      }
    }

    function stopRecording() {
      if (mediaRecorderRef.current?.state !== "inactive") {
        mediaRecorderRef.current?.stop();
      }
    }

  function clearHistory() {
    const welcome = initialMessages();
    setMessages(welcome);
    setConversationId(createConversationId());
  }

  if (!isOpen) {
    return (
      <button
        className="fieldwise-chat-toggle"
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
      className={`fieldwise-chat-panel ${isMinimized ? "is-minimized" : ""}`}
      aria-label="Fieldwise AI Assistant"
    >
      <header className="fieldwise-chat-header">
        <div className="fieldwise-chat-title">
          <span><Leaf size={18} aria-hidden="true" /></span>
          <div><b>Fieldwise AI Assistant</b><small>Auto-detect · Multilingual</small></div>
        </div>
        <div className="fieldwise-chat-controls">
          <button type="button" aria-label="Clear chat history" title="Clear chat history" onClick={clearHistory}>
            <RotateCcw size={16} aria-hidden="true" />
          </button>
          <button type="button" aria-label={isMinimized ? "Expand chat" : "Minimize chat"} onClick={() => setIsMinimized((current) => !current)}>
            <Minus size={18} aria-hidden="true" />
          </button>
          <button type="button" aria-label="Close chat" onClick={() => setIsOpen(false)}>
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
              disabled={isTyping}
            />
            <button
              type="button"
              className={isRecording ? "fieldwise-chat-mic recording" : "fieldwise-chat-mic"}
              aria-label={isRecording ? "Stop recording" : "Start voice command"}
              disabled={isProcessingVoice || isTyping}
              onClick={isRecording ? stopRecording : startRecording}
            >
              {isRecording ? <Square size={17} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
            </button>
            <button type="submit" aria-label="Send message" disabled={!input.trim() || isTyping}>
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
          {(isRecording || isProcessingVoice || voiceError) && (
            <div className="fieldwise-chat-voice-status" role="status">
              {isRecording && <span><i />Recording {recordingSeconds}s</span>}
              {isProcessingVoice && <span>Processing voice…</span>}
              {voiceError && <span className="error">{voiceError}</span>}
              {isRecording && (
                <button type="button" onClick={cancelRecording}>Cancel</button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
