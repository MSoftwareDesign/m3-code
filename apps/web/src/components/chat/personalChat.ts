export type PersonalChatProvider = "chatgpt" | "gemini";

const CHAT_URLS: Record<PersonalChatProvider, string> = {
  chatgpt: "https://chatgpt.com/",
  gemini: "https://gemini.google.com/",
};

export function openPersonalChat(provider: PersonalChatProvider = "chatgpt") {
  window.open(CHAT_URLS[provider], "_blank", "noopener");
}
