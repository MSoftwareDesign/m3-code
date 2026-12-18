import { createContext } from "react";

export const LocalChatSource = createContext<(() => { key: string; brief: string }) | null>(null);

export function compactConversationBrief(
  messages: ReadonlyArray<{ type: "user_message" | "assistant_message"; text: string }>,
): string {
  const recent = [
    ...new Set([
      messages.find((message) => message.type === "user_message"),
      messages.findLast((message) => message.type === "assistant_message"),
      messages.findLast((message) => message.type === "user_message"),
    ]),
  ];
  return recent
    .flatMap((message) => {
      if (!message?.text.trim()) return [];
      const text = [...message.text.trim().replace(/\s+/g, " ")];
      const snippet = text.slice(0, 420).join("");
      return [
        `${message.type === "user_message" ? "Request" : "Last update"}: ${snippet}${text.length > 420 ? "…" : ""}`,
      ];
    })
    .join("\n");
}
