import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Send, Sparkles, User } from 'lucide-react';
import { suggestActionFromText } from '../../ai/openaiClient';
import buildManualGuide, { buildManualGuideForAiAction } from '../../utils/assistantGuides';

type ChatMessage = { role: 'user' | 'assistant'; content: string };

const hasOpenAI = !!import.meta.env.VITE_OPENAI_API_KEY;

const ChatBotPanel: React.FC = () => {
    const [messages, setMessages] = useState<ChatMessage[]>([{
        role: 'assistant',
        content: 'Hola, soy tu asistente. Dame una instrucción y te responderé de forma precisa sólo con los pasos necesarios. Ej: "¿Cómo crear una clase?"'
    }]);
    const [input, setInput] = useState('');
    const [sending, setSending] = useState(false);
    const bottomRef = useRef<HTMLDivElement | null>(null);
    const canSend = useMemo(() => input.trim().length > 0 && !sending, [input, sending]);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ block: 'end' });
    }, [messages, sending]);

    const handleSend = async () => {
        if (!canSend) return;
        const userText = input.trim();
        setInput('');
        setSending(true);
        setMessages(prev => [...prev, { role: 'user', content: userText }]);
        try {
            let aiJson: unknown = null;
            if (hasOpenAI) {
                aiJson = await suggestActionFromText(userText);
            }
            const precise = hasOpenAI
                ? buildManualGuideForAiAction(aiJson as Parameters<typeof buildManualGuideForAiAction>[0], userText)
                : buildManualGuide(userText);
            setMessages(prev => [...prev, { role: 'assistant', content: precise }]);
        } catch {
            setMessages(prev => [...prev, { role: 'assistant', content: 'Ocurrió un error al procesar tu consulta.' }]);
        } finally {
            setSending(false);
        }
    };

    return (
        <div className="chat-panel">
            <div className="chat-messages" role="log" aria-live="polite">
                <p className="chat-intro"><Sparkles size={13} /> Pregúntame sobre diagramas UML</p>
                {messages.map((m, idx) => (
                    <div key={idx} className={`chat-row ${m.role}`}>
                        <span className="chat-avatar" aria-hidden="true">
                            {m.role === 'assistant' ? <Bot size={15} /> : <User size={15} />}
                        </span>
                        <div className={`chat-bubble ${m.role}`}>{m.content}</div>
                    </div>
                ))}
                {sending && (
                    <div className="chat-row assistant">
                        <span className="chat-avatar" aria-hidden="true"><Bot size={15} /></span>
                        <div className="chat-bubble assistant chat-typing">Pensando…</div>
                    </div>
                )}
                <div ref={bottomRef} />
            </div>

            <div className="chat-composer">
                <input
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                    placeholder="Pregunta sobre diagramas UML…"
                    aria-label="Mensaje para el asistente"
                />
                <button type="button" onClick={handleSend} disabled={!canSend} aria-label="Enviar mensaje" title="Enviar">
                    <Send size={16} />
                </button>
            </div>

            {!hasOpenAI && (
                <div className="chat-warning" role="status">
                    IA desactivada. Define <code>VITE_OPENAI_API_KEY</code> para habilitarla.
                </div>
            )}
        </div>
    );
};

export default ChatBotPanel;
