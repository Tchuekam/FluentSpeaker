import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, Bot, MessageSquarePlus, Sparkles, User2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { sendChat, type ChatMessage } from "../lib/chat";

type Message = ChatMessage & {
  id: string;
};

const WELCOME_PROMPTS = [
  "Plan my week and highlight the highest-leverage tasks.",
  "Help me write a polished outreach message.",
  "Brainstorm a product idea with a premium feel.",
  "Turn rough notes into a sharp action plan.",
];

const INITIAL_MESSAGE: Message = {
  id: "assistant-welcome",
  role: "assistant",
  content:
    "Welcome back. I can help you think, write, plan, and build. Start with a question or pick a direction below.",
};

export default function ChatExperience() {
  const [showWelcome, setShowWelcome] = useState(true);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([INITIAL_MESSAGE]);
  const [isSending, setIsSending] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagePaneRef = useRef<HTMLDivElement | null>(null);

  const suggestionSet = useMemo(() => {
    const base = messages.length <= 1 ? WELCOME_PROMPTS : [];
    return base.slice(0, 4);
  }, [messages.length]);

  useEffect(() => {
    if (!showWelcome) {
      window.setTimeout(() => textareaRef.current?.focus(), 350);
    }
  }, [showWelcome]);

  useEffect(() => {
    if (messagePaneRef.current) {
      messagePaneRef.current.scrollTo({
        top: messagePaneRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  }, [messages, isSending]);

  const revealChat = (prefill?: string) => {
    if (prefill) {
      setDraft(prefill);
    }
    setShowWelcome(false);
  };

  const handleSubmit = async (nextContent?: string) => {
    const content = (nextContent ?? draft).trim();
    if (!content || isSending) {
      return;
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content,
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setDraft("");
    setIsSending(true);
    setShowWelcome(false);

    try {
      const reply = await sendChat(
        nextMessages.map(({ role, content: text }) => ({
          role,
          content: text,
        })),
      );

      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: reply,
        },
      ]);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Something went wrong while contacting the model.";
      toast.error(message);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#171513] text-[#f6efe4]">
      <div className="absolute inset-0">
        <div className="absolute left-[-8%] top-[-12%] h-[28rem] w-[28rem] rounded-full bg-[#d97848]/14 blur-3xl" />
        <div className="absolute bottom-[-18%] right-[-8%] h-[34rem] w-[34rem] rounded-full bg-[#7d5f49]/18 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.05),transparent_35%),linear-gradient(180deg,#1a1715_0%,#141210_100%)]" />
        <div className="absolute inset-0 opacity-[0.08] [background-image:linear-gradient(rgba(255,255,255,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] [background-size:120px_120px]" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-6xl items-center justify-center p-4 md:p-8">
        <AnimatePresence mode="wait">
          {showWelcome ? (
            <motion.section
              key="welcome"
              initial={{ opacity: 0, scale: 0.92, y: 32 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 1.14, filter: "blur(12px)" }}
              transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
              className="flex w-full max-w-4xl flex-col items-center gap-8 text-center"
            >
              <div className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs uppercase tracking-[0.28em] text-[#e0b18f]">
                Local OpenAI Chat
              </div>

              <div className="space-y-4">
                <p className="text-sm uppercase tracking-[0.45em] text-white/45">
                  Welcome screen
                </p>
                <h1 className="text-5xl font-medium leading-none tracking-tight text-[#f4e5d2] md:text-7xl">
                  <span className="mr-3 text-[#df7f54]">✺</span>
                  Back at it.
                </h1>
                <p className="mx-auto max-w-2xl text-balance text-base leading-7 text-white/62 md:text-lg">
                  Start in focus mode, then zoom straight into a private chat space
                  built for fast thinking, writing, and strategy.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button
                  onClick={() => revealChat()}
                  className="h-11 rounded-full bg-[#f0dfc8] px-5 text-[#1a1715] hover:bg-[#f6ead8]"
                >
                  <MessageSquarePlus className="mr-2 size-4" />
                  Enter chat
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    revealChat(WELCOME_PROMPTS[0]);
                  }}
                  className="h-11 rounded-full border-white/12 bg-white/5 px-5 text-[#f7efe4] hover:bg-white/10"
                >
                  <Sparkles className="mr-2 size-4" />
                  Start with a prompt
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3">
                {WELCOME_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => revealChat(prompt)}
                    className="rounded-full border border-white/10 bg-[#211d1a]/80 px-4 py-2 text-sm text-white/74 transition hover:border-[#d97848]/40 hover:bg-[#2a241f] hover:text-white"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </motion.section>
          ) : (
            <motion.section
              key="chat"
              initial={{ opacity: 0, scale: 0.76, y: 46 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
              className="flex h-[min(92vh,860px)] w-full max-w-5xl flex-col"
            >
              <Card className="flex h-full flex-col overflow-hidden rounded-[2rem] border border-white/10 bg-[#11100f]/78 py-0 shadow-[0_40px_140px_rgba(0,0,0,0.52)] backdrop-blur-2xl">
                <header className="flex flex-col gap-4 border-b border-white/8 px-5 py-5 md:flex-row md:items-center md:justify-between md:px-7">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 rounded-full border border-[#df7f54]/25 bg-[#df7f54]/10 px-3 py-1 text-[11px] uppercase tracking-[0.28em] text-[#efb18f]">
                      <span className="inline-block size-2 rounded-full bg-[#df7f54]" />
                      Welcome complete
                    </div>
                    <h2 className="text-2xl font-medium tracking-tight text-[#f4e5d2] md:text-3xl">
                      Studio Chat
                    </h2>
                    <p className="text-sm text-white/52">
                      Your welcome screen zoomed into a live OpenAI chat.
                    </p>
                  </div>

                  <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/60">
                    Model route: local proxy
                  </div>
                </header>

                <div
                  ref={messagePaneRef}
                  className="flex-1 space-y-5 overflow-y-auto px-4 py-5 md:px-7"
                >
                  {messages.map((message) => (
                    <motion.div
                      key={message.id}
                      initial={{ opacity: 0, y: 18 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`flex ${
                        message.role === "assistant" ? "justify-start" : "justify-end"
                      }`}
                    >
                      <div
                        className={`flex max-w-[90%] gap-3 md:max-w-[78%] ${
                          message.role === "assistant"
                            ? "flex-row"
                            : "flex-row-reverse"
                        }`}
                      >
                        <div
                          className={`mt-1 flex size-9 shrink-0 items-center justify-center rounded-2xl border ${
                            message.role === "assistant"
                              ? "border-[#df7f54]/20 bg-[#df7f54]/12 text-[#f1a57d]"
                              : "border-white/10 bg-white/8 text-white/72"
                          }`}
                        >
                          {message.role === "assistant" ? (
                            <Bot className="size-4" />
                          ) : (
                            <User2 className="size-4" />
                          )}
                        </div>

                        <div
                          className={`rounded-[1.6rem] border px-4 py-3 text-[15px] leading-7 shadow-[0_12px_40px_rgba(0,0,0,0.18)] ${
                            message.role === "assistant"
                              ? "border-white/8 bg-[#201c18] text-[#f4ecdf]"
                              : "border-[#df7f54]/22 bg-[linear-gradient(180deg,#df7f54_0%,#c96d43_100%)] text-[#140f0b]"
                          }`}
                        >
                          <p className="whitespace-pre-wrap">{message.content}</p>
                        </div>
                      </div>
                    </motion.div>
                  ))}

                  {isSending ? (
                    <motion.div
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex justify-start"
                    >
                      <div className="flex items-center gap-3 rounded-full border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/58">
                        <span className="flex gap-1">
                          <span className="size-2 animate-bounce rounded-full bg-[#df7f54] [animation-delay:-0.2s]" />
                          <span className="size-2 animate-bounce rounded-full bg-[#df7f54] [animation-delay:-0.1s]" />
                          <span className="size-2 animate-bounce rounded-full bg-[#df7f54]" />
                        </span>
                        Thinking...
                      </div>
                    </motion.div>
                  ) : null}
                </div>

                <footer className="space-y-4 border-t border-white/8 bg-[#161311]/88 px-4 py-4 md:px-7">
                  {suggestionSet.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {suggestionSet.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => setDraft(prompt)}
                          className="rounded-full border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/64 transition hover:bg-white/10 hover:text-white"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="rounded-[1.8rem] border border-white/10 bg-[#221f1b]/95 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                    <textarea
                      ref={textareaRef}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void handleSubmit();
                        }
                      }}
                      placeholder="Message your assistant..."
                      className="min-h-[110px] w-full resize-none bg-transparent px-2 py-2 text-[15px] leading-7 text-[#f8f2e9] outline-none placeholder:text-white/28"
                    />

                    <div className="mt-3 flex items-center justify-between gap-3">
                      <p className="text-xs uppercase tracking-[0.24em] text-white/35">
                        Shift + Enter for newline
                      </p>

                      <Button
                        onClick={() => void handleSubmit()}
                        disabled={isSending || !draft.trim()}
                        className="h-11 rounded-full bg-[#f0dfc8] px-5 text-[#1a1715] hover:bg-[#f6ead8] disabled:bg-white/10 disabled:text-white/32"
                      >
                        Send
                        <ArrowUp className="ml-2 size-4" />
                      </Button>
                    </div>
                  </div>
                </footer>
              </Card>
            </motion.section>
          )}
        </AnimatePresence>
      </div>
    </main>
  );
}
