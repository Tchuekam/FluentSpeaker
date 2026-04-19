export type ChatRole = "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

export async function sendChat(messages: ChatMessage[]) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messages }),
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload.error || "The chat request failed.");
  }

  if (typeof payload.reply !== "string" || !payload.reply.trim()) {
    throw new Error("The model returned an empty reply.");
  }

  return payload.reply as string;
}
