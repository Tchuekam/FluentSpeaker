import { GoogleGenAI } from "@google/genai";
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

type ProxyError = Error & {
  status?: number;
  code?: string;
  retryable?: boolean;
};

function json(res: any, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

async function readBody(req: any) {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function createProxyError(
  message: string,
  options: {
    status?: number;
    code?: string;
    retryable?: boolean;
  } = {},
) {
  const error = new Error(message) as ProxyError;
  error.status = options.status;
  error.code = options.code;
  error.retryable = options.retryable;
  return error;
}

function extractErrorPayload(raw: string) {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    return null;
  }

  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeAiError(error: unknown, provider: "Gemini" | "OpenAI") {
  const source = error instanceof Error ? error : createProxyError(String(error));
  const parsed = extractErrorPayload(source.message);
  const payload = parsed && typeof parsed === "object"
    ? ((parsed as { error?: unknown }).error ?? parsed)
    : null;

  let message = source.message.replace(/\s+/g, " ").trim();
  let status = source.status;
  let code = source.code;

  if (payload && typeof payload === "object") {
    const typedPayload = payload as {
      message?: unknown;
      code?: unknown;
      status?: unknown;
    };

    if (typeof typedPayload.message === "string" && typedPayload.message.trim()) {
      message = typedPayload.message.trim();
    }

    if (typeof typedPayload.code === "number" && status === undefined) {
      status = typedPayload.code;
    }

    if (typeof typedPayload.code === "string" && !code) {
      code = typedPayload.code;
    }

    if (typeof typedPayload.status === "string" && !code) {
      code = typedPayload.status;
    }
  }

  if (status === 429 || /quota|rate limit|resource exhausted/i.test(message)) {
    return createProxyError(
      `${provider} is out of quota right now. Please try again later.`,
      { status: 429, code: code ?? "quota_exceeded", retryable: false },
    );
  }

  if (status === 401 || /incorrect api key|invalid api key|unauthorized/i.test(message)) {
    return createProxyError(`${provider} credentials are invalid. Check the API key.`, {
      status: 401,
      code: code ?? "invalid_api_key",
      retryable: false,
    });
  }

  if (status !== undefined && status >= 400 && status < 500) {
    return createProxyError(message || `${provider} request failed.`, {
      status,
      code,
      retryable: false,
    });
  }

  if (/timeout|timed out|network|fetch failed|econnreset/i.test(message)) {
    return createProxyError(`${provider} is temporarily unavailable. Please try again.`, {
      status: status ?? 503,
      code: code ?? "temporary_unavailable",
      retryable: true,
    });
  }

  return createProxyError(message || `${provider} request failed.`, {
    status,
    code,
    retryable: status ? status >= 500 : true,
  });
}

function isQuotaError(error: ProxyError) {
  return error.status === 429 || error.code === "quota_exceeded";
}

function mapVoiceToOpenAiVoice(voice: string) {
  const voiceMap: Record<string, string> = {
    Sulafat: "sage",
    Achird: "alloy",
    Despina: "ash",
    Enceladus: "ballad",
    Kore: "sage",
    Puck: "verse",
    Charon: "onyx",
    Zephyr: "coral",
  };

  return voiceMap[voice] ?? "sage";
}

function buildSpeechPrompt(text: string, voice: string) {
  const voiceStyle: Record<string, string> = {
    Sulafat: "warm, grounded, and human",
    Achird: "friendly, natural, and conversational",
    Despina: "smooth, polished, and calm",
    Enceladus: "soft, intimate, and airy",
    Kore: "balanced, clear, and natural",
    Puck: "upbeat, lively, and expressive",
    Charon: "deep, steady, and confident",
    Zephyr: "bright, gentle, and easygoing",
  };

  const style = voiceStyle[voice] ?? "natural and conversational";
  return [
    `Read the text below in a ${style} speaking style.`,
    "Preserve the exact wording.",
    "Do not add introductions, labels, or extra commentary.",
    "Use subtle pauses and expressive human prosody.",
    "",
    text,
  ].join("\n");
}

async function requestOpenAiSpeech(text: string, voice: string, env: Record<string, string>) {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    throw createProxyError("OpenAI fallback is not configured.", {
      status: 500,
      code: "missing_openai_key",
      retryable: false,
    });
  }

  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini-tts",
      voice: mapVoiceToOpenAiVoice(voice),
      input: text,
      response_format: "pcm",
    }),
  });

  if (!response.ok) {
    throw normalizeAiError(
      createProxyError(await response.text(), { status: response.status }),
      "OpenAI",
    );
  }

  const audioBuffer = Buffer.from(await response.arrayBuffer());
  if (audioBuffer.length === 0) {
    throw createProxyError("OpenAI returned empty audio.", {
      status: 502,
      code: "empty_audio",
      retryable: true,
    });
  }

  return audioBuffer.toString("base64");
}

function getGeminiClient(env: Record<string, string>) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY in .env.local.");
  }

  return new GoogleGenAI({ apiKey });
}

async function createChatReply(messages: ChatMessage[], env: Record<string, string>) {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    throw createProxyError("Missing OPENAI_API_KEY in .env.local.", {
      status: 500,
      code: "missing_openai_key",
      retryable: false,
    });
  }

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: env.OPENAI_MODEL || "gpt-4.1-mini",
      messages: [
        {
          role: "system",
          content:
            "You are a warm, stylish, concise assistant inside a premium local chat app. Be helpful, confident, and clear.",
        },
        ...messages,
      ],
      temperature: 0.85,
    }),
  });

  const payload = await response.json();
  if (!response.ok) {
    throw normalizeAiError(
      createProxyError(payload?.error?.message || "OpenAI request failed.", {
        status: response.status,
      }),
      "OpenAI",
    );
  }

  const reply = payload?.choices?.[0]?.message?.content;
  if (typeof reply !== "string" || !reply.trim()) {
    throw new Error("OpenAI returned an empty chat response.");
  }

  return reply;
}

async function extractDocumentText(
  base64Data: string,
  mimeType: string,
  env: Record<string, string>,
) {
  const ai = getGeminiClient(env);
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        parts: [
          {
            inlineData: {
              data: base64Data,
              mimeType,
            },
          },
          {
            text: "Extract all the text from this document accurately. Maintain the structure as much as possible.",
          },
        ],
      },
    ],
  });

  return response.text || "";
}

async function transcribeAudio(
  base64Data: string,
  mimeType: string,
  env: Record<string, string>,
) {
  const ai = getGeminiClient(env);
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        parts: [
          {
            inlineData: {
              data: base64Data,
              mimeType,
            },
          },
          {
            text: "Transcribe this audio accurately.",
          },
        ],
      },
    ],
  });

  return response.text || "";
}

async function generateSpeech(text: string, voice: string, env: Record<string, string>) {
  const ai = getGeminiClient(env);
  let response;
  const prompt = buildSpeechPrompt(text, voice);

  try {
    response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: prompt }] }],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voice },
          },
        },
      },
    });
  } catch (error) {
    throw normalizeAiError(error, "Gemini");
  }

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw createProxyError("Failed to generate speech audio.", {
      status: 502,
      code: "empty_audio",
      retryable: true,
    });
  }

  return base64Audio;
}

function localAiProxy(env: Record<string, string>) {
  const register = (middlewares: any) => {
    middlewares.use((req: any, res: any, next: any) => {
      const pathname = req.url ? new URL(req.url, "http://localhost").pathname : "";
      const isPost = req.method === "POST";
      const isChat = isPost && pathname === "/api/chat";
      const isGemini = isPost && pathname.startsWith("/api/gemini/");

      if (!isChat && !isGemini) {
        next();
        return;
      }

      void (async () => {
        try {
          const body = await readBody(req);

          if (pathname === "/api/chat") {
            const messages = Array.isArray(body?.messages)
              ? body.messages
                  .filter(
                    (message: ChatMessage) =>
                      (message?.role === "user" || message?.role === "assistant") &&
                      typeof message?.content === "string" &&
                      message.content.trim().length > 0,
                  )
                  .map((message: ChatMessage) => ({
                    role: message.role,
                    content: message.content.trim(),
                  }))
              : [];

            if (messages.length === 0) {
              json(res, 400, { error: "Please send at least one chat message." });
              return;
            }

            const reply = await createChatReply(messages, env);
            json(res, 200, { reply });
            return;
          }

          if (pathname === "/api/gemini/extract") {
            const base64Data = typeof body?.base64Data === "string" ? body.base64Data : "";
            const mimeType = typeof body?.mimeType === "string" ? body.mimeType : "";
            if (!base64Data || !mimeType) {
              json(res, 400, { error: "Document data is required." });
              return;
            }

            const text = await extractDocumentText(base64Data, mimeType, env);
            json(res, 200, { text });
            return;
          }

          if (pathname === "/api/gemini/transcribe") {
            const base64Data = typeof body?.base64Data === "string" ? body.base64Data : "";
            const mimeType = typeof body?.mimeType === "string" ? body.mimeType : "";
            if (!base64Data || !mimeType) {
              json(res, 400, { error: "Audio data is required." });
              return;
            }

            const text = await transcribeAudio(base64Data, mimeType, env);
            json(res, 200, { text });
            return;
          }

          if (pathname === "/api/gemini/speech") {
            const text = typeof body?.text === "string" ? body.text.trim() : "";
            const voice = typeof body?.voice === "string" ? body.voice.trim() : "";
            if (!text || !voice) {
              json(res, 400, {
                error: "Text and voice are required.",
                code: "invalid_request",
                retryable: false,
              });
              return;
            }

            try {
              const audio = await generateSpeech(text, voice, env);
              json(res, 200, { audio, provider: "gemini" });
            } catch (error) {
              const normalizedGeminiError = normalizeAiError(error, "Gemini");

              if (isQuotaError(normalizedGeminiError) && env.OPENAI_API_KEY) {
                const audio = await requestOpenAiSpeech(text, voice, env);
                json(res, 200, { audio, provider: "openai" });
                return;
              }

              throw normalizedGeminiError;
            }
            return;
          }

          json(res, 404, { error: "Route not found." });
        } catch (error) {
          const provider =
            pathname === "/api/chat" ? "OpenAI" : "Gemini";
          const normalizedError = normalizeAiError(error, provider);
          json(res, normalizedError.status ?? 500, {
            error: normalizedError.message,
            code: normalizedError.code,
            retryable: normalizedError.retryable,
          });
        }
      })();
    });
  };

  return {
    name: "local-ai-proxy",
    configureServer(server: any) {
      register(server.middlewares);
    },
    configurePreviewServer(server: any) {
      register(server.middlewares);
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss(), localAiProxy(env)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: "0.0.0.0",
      port: 5900,
      strictPort: true,
      hmr: process.env.DISABLE_HMR !== 'true',
    },
    preview: {
      host: "0.0.0.0",
      port: 5900,
      strictPort: true,
    },
  };
});
