import { createFileRoute } from "@tanstack/react-router";
import { SharedChatPage } from "../components/rooms/SharedRooms";

export const Route = createFileRoute("/_chat/shared/$room/$chat")({
  component: SharedRoute,
});
function SharedRoute() {
  const { room, chat } = Route.useParams();
  return <SharedChatPage key={room + chat} roomId={room} chat={chat} />;
}
