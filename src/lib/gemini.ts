type GeminiTextResponse = {
  text?: string;
  error?: string;
  code?: string;
  status?: number;
  retryable?: boolean;
};

type GeminiAudioResponse = {
  audio?: string;
  error?: string;
  code?: string;
  status?: number;
  retryable?: boolean;
  provider?: string;
};

type ApiRequestError = Error & {
  code?: string;
  status?: number;
  retryable?: boolean;
};

function createApiRequestError(
  payload: GeminiTextResponse | GeminiAudioResponse,
  fallbackMessage: string,
): ApiRequestError {
  const error = new Error(payload.error || fallbackMessage) as ApiRequestError;
  error.code = payload.code;
  error.status = payload.status;
  error.retryable = payload.retryable;
  return error;
}

export async function extractTextFromDocument(file: File): Promise<string> {
  const base64Data = await fileToBase64(file);
  const response = await fetch("/api/gemini/extract", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      base64Data,
      mimeType: file.type,
    }),
  });

  const payload = (await response.json()) as GeminiTextResponse;
  if (!response.ok) {
    throw createApiRequestError(payload, "Failed to extract document text.");
  }

  return payload.text || "";
}

export async function transcribeAudio(file: File): Promise<string> {
  const base64Data = await fileToBase64(file);
  const response = await fetch("/api/gemini/transcribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      base64Data,
      mimeType: file.type,
    }),
  });

  const payload = (await response.json()) as GeminiTextResponse;
  if (!response.ok) {
    throw createApiRequestError(payload, "Failed to transcribe audio.");
  }

  return payload.text || "";
}

export async function generateSpeech(text: string, voice: string): Promise<string> {
  const response = await fetch("/api/gemini/speech", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text,
      voice,
    }),
  });

  const payload = (await response.json()) as GeminiAudioResponse;
  if (!response.ok || !payload.audio) {
    throw createApiRequestError(payload, "Failed to generate speech audio.");
  }

  return payload.audio;
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => {
      const base64String = (reader.result as string).split(",")[1];
      resolve(base64String);
    };
    reader.onerror = (error) => reject(error);
  });
}
