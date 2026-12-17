import { type ActionArgs, type JobContext, register } from "@empty/module-sdk";
import { accounts } from "./accounts";
import { listOf, objectOf, textOf } from "./json";
import { keptAttachments, keptMessage } from "./messenger";

const connectorOf = async (context: JobContext, account: string) =>
  (await context.sources.reported(accounts, account)).connector;

export async function messagesOlder(
  context: JobContext,
  { account, conversation, before, limit }: ActionArgs<"messages-messenger/messagesOlder">,
) {
  const answer = objectOf(
    await context.connectors.call(await connectorOf(context, account), "earlier", {
      conversation,
      before,
      limit,
    }),
  );
  return { messages: listOf(answer.messages).flatMap((entry) => keptMessage(entry) ?? []) };
}

export async function messagesSearch() {
  return { messages: [] };
}

export async function messagesAttachment(
  context: JobContext,
  { account, id }: ActionArgs<"messages-messenger/messagesAttachment">,
) {
  const answer = objectOf(
    await context.connectors.call(await connectorOf(context, account), "attachment", { id }),
  );
  const file = objectOf(answer.file);
  const base64 = textOf(file.base64);
  const mediaType = textOf(file.media_type);
  return {
    attachment: keptAttachments([answer.attachment ?? null])[0] ?? { id },
    file: base64 === null || mediaType === null ? null : { base64, media_type: mediaType },
    kept: base64 === null ? ("at_source" as const) : ("here" as const),
  };
}

export const chatLink = (conversation: string) =>
  `https://www.facebook.com/messages/t/${encodeURIComponent(conversation)}`;

export async function messagesOpenChat(
  context: JobContext,
  { conversation }: ActionArgs<"messages-messenger/messagesOpenChat">,
) {
  await context.navigate(chatLink(conversation));
  return { opened: true };
}

export const messagesSource = register("messages", "source", {
  older: messagesOlder,
  search: messagesSearch,
  attachment: messagesAttachment,
  openChat: messagesOpenChat,
  reactions: { kinds: null, most: 1 },
});
