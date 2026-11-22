import React, { useMemo, useState, useRef, useEffect } from "react";
import { Mic, Square, Loader2, Sparkles, Type } from "lucide-react";
import { suggestActionsFromText, transcribeAudio, type ActionSuggestion } from "../ai/openaiClient";

interface AudioRecorderProps {
  onTranscript: (text: string) => void;
}

function AudioRecorder({ onTranscript }: AudioRecorderProps) {
  // Graba 10s con MediaRecorder y envía el audio a Whisper; no muestra texto intermedio
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const stopTimerRef = useRef<number | null>(null);
  const MAX_RECORDING_MS = 10000; // 10 segundos

  useEffect(() => {
    return () => {
      if (stopTimerRef.current) {
        clearTimeout(stopTimerRef.current);
        stopTimerRef.current = null;
      }
      try { mediaRecorderRef.current?.stop(); } catch { /* noop */ }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: { ideal: 1 },
          sampleRate: { ideal: 16000 },
        },
      });
      streamRef.current = stream;

      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const mimeType = MediaRecorder.isTypeSupported
        ? candidates.find((t) => MediaRecorder.isTypeSupported(t)) || ''
        : '';
      const mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      chunksRef.current = [];

      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        setIsTranscribing(true);
        const text = await transcribeAudio(blob, { language: 'es' });
        setIsTranscribing(false);
        if (text && text.trim()) {
          onTranscript(text.trim());
        } else {
          alert('No se pudo transcribir el audio.');
        }
      };

      mr.start();
      setIsRecording(true);
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      stopTimerRef.current = window.setTimeout(() => {
        try { mr.stop(); } catch { /* noop */ }
        setIsRecording(false);
      }, MAX_RECORDING_MS);
    } catch (err) {
      console.error('getUserMedia error', err);
      alert('No se pudo acceder al micrófono. Verifica permisos y que el sitio esté en HTTPS.');
    }
  };

  const stopRecording = () => {
    if (stopTimerRef.current) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    try { mediaRecorderRef.current?.stop(); } catch { /* noop */ }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
  };

  return (
    <div className="voice-card">
      <button
        type="button"
        className={`voice-mic${isRecording ? ' recording' : ''}`}
        aria-label={isRecording ? 'Detener grabación' : 'Iniciar grabación'}
        onClick={isRecording ? stopRecording : startRecording}
        disabled={isTranscribing}
      >
        {isTranscribing ? <Loader2 size={26} className="spin" /> : isRecording ? <Square size={24} /> : <Mic size={26} />}
      </button>
      <p className="voice-hint">
        {isTranscribing
          ? 'Procesando audio…'
          : isRecording
            ? 'Grabando 10 segundos… haz clic para detener'
            : 'Haz clic en el micrófono para grabar 10 segundos'}
      </p>
    </div>
  );
}

const AudioIAPage: React.FC = () => {
  const [aiResults, setAiResults] = useState<ActionSuggestion[]>([]);
  const [isCallingAI, setIsCallingAI] = useState(false);
  const [manualPrompt, setManualPrompt] = useState("");
  const [tab, setTab] = useState<'voz' | 'texto'>("voz");
  const aiResultPretty = useMemo(() => JSON.stringify(aiResults, null, 2), [aiResults]);

  const applySuggestion = (s: ActionSuggestion | undefined) => {
    if (!s) return;
    const evt = new CustomEvent<ActionSuggestion>('diagram-ai-action', { detail: s });
    window.dispatchEvent(evt);
  };

  const applyAll = async (list: ActionSuggestion[]) => {
    for (const s of list) {
      applySuggestion(s);
      await new Promise((r) => setTimeout(r, 60));
    }
  };

  return (
    <div className="voice-panel">
      <div className="voice-tabs" role="tablist" aria-label="Modo de entrada">
        <button type="button" role="tab" aria-selected={tab === 'voz'} className={tab === 'voz' ? 'active' : ''} onClick={() => setTab('voz')}>
          <Mic size={14} /> Voz
        </button>
        <button type="button" role="tab" aria-selected={tab === 'texto'} className={tab === 'texto' ? 'active' : ''} onClick={() => setTab('texto')}>
          <Type size={14} /> Texto
        </button>
      </div>

      {tab === 'voz' && (
        <AudioRecorder
          onTranscript={async (t) => {
            setIsCallingAI(true);
            const suggestions = await suggestActionsFromText(t);
            setAiResults(suggestions);
            setIsCallingAI(false);
          }}
        />
      )}

      {tab === 'texto' && (
        <div className="voice-text">
          <textarea
            value={manualPrompt}
            onChange={(e) => setManualPrompt(e.target.value)}
            placeholder="Describe la acción que quieres aplicar al diagrama…"
            aria-label="Consulta para el asistente"
          />
          <button
            type="button"
            className="ai-btn primary"
            disabled={!manualPrompt.trim() || isCallingAI}
            onClick={async () => {
              setIsCallingAI(true);
              const suggestions = await suggestActionsFromText(manualPrompt);
              setAiResults(suggestions);
              setIsCallingAI(false);
            }}
          >
            {isCallingAI ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Generar sugerencia
          </button>
        </div>
      )}

      <div className="voice-results">
        <h4>Resultados</h4>
        {isCallingAI && <p className="voice-hint"><Loader2 size={13} className="spin" /> Procesando…</p>}
        <pre>{aiResultPretty}</pre>
        <div className="voice-actions">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => applySuggestion(aiResults[0])}
            disabled={aiResults.length === 0 || aiResults[0]?.type === 'noop'}
          >
            Aplicar 1.º resultado
          </button>
          <button
            type="button"
            className="ai-btn primary"
            onClick={() => applyAll(aiResults)}
            disabled={aiResults.length === 0}
          >
            Aplicar todos
          </button>
        </div>
      </div>
    </div>
  );
};

export default AudioIAPage;
