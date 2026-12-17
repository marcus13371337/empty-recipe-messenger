import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, failureFrom, test } from "@empty/module-sdk/testing";
import { chatLink } from "./actions";
import { ANNA, BO, ME, setUp } from "./fakeHelper.test-harness";
import { UNSUPPORTED } from "./messenger";

test("a sync keeps the chats and their last 30 days, named as in Messenger", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.chat("t2", [ANNA, BO], { group: true });
  fake.said("t1", ANNA, "Long ago", 60 * 24 * 40);
  fake.said("t1", ANNA, "Dinner on Friday?", 30);
  fake.said("t1", ME, "Yes!", 20);
  fake.said("t2", BO, "Look at this", 10);

  await engine.job("messages-messenger/sync");

  const withAnna = await chat("t1");
  expect(withAnna.conversation).toMatchObject({
    title: "Anna",
    group: false,
    service: "Messenger",
  });
  expect(withAnna.messages.map(({ text, from_me }) => ({ text, from_me }))).toEqual([
    { text: "Dinner on Friday?", from_me: false },
    { text: "Yes!", from_me: true },
  ]);
  const group = await chat("t2");
  expect(group.conversation).toMatchObject({ group: true });
  expect(group.messages[0]).toMatchObject({ text: "Look at this", from_name: "Bo" });
});

test("a sync sends every person as a Messenger chat id", async () => {
  const { engine, fake, chat } = await setUp();
  const unknown = { id: "400", name: "" };
  fake.chat("t1", [ANNA, BO, unknown], { group: true });
  const said = fake.said("t1", ME, "Pizza?", 10);
  fake.said("t1", BO, "Yes", 5);
  await engine.job("messages-messenger/sync");
  fake.emit("reaction", {
    conversation_id: "t1",
    message_id: said.id ?? "",
    sender_id: ANNA.id,
    emoji: "👍",
    at: new Date().toISOString(),
  });

  await engine.job("messages-messenger/sync");

  const { conversation, messages } = await chat("t1");
  expect(conversation?.participants).toMatchObject([
    { handle: ANNA.id, kind: "id", name: "Anna" },
    { handle: BO.id, kind: "id", name: "Bo" },
    { handle: unknown.id, kind: "id", name: null },
  ]);
  expect(messages.at(-1)).toMatchObject({ from_handle: BO.id, from_kind: "id" });
  expect(messages[0]?.reactions).toMatchObject([{ from: { handle: ANNA.id, kind: "id" } }]);
});

test("with messages-people on, a Messenger person comes into People unlinked, and the chat takes their People name once linked", async () => {
  const { engine, fake, chat } = await setUp({ alongside: ["messages-people"] });
  fake.chat("t1", [ANNA]);
  fake.chat("t2", [ANNA, BO], { group: true });
  fake.chat("t3", [ANNA, BO], { group: true, name: "Climbing" });
  fake.said("t1", ANNA, "Hej", 5);

  await engine.job("messages-messenger/sync");
  expect(await engine.collection("people/handles").query()).toMatchObject([
    { value: ANNA.id, service: "Messenger", name: "Anna", someone: null },
    { value: BO.id, service: "Messenger", name: "Bo", someone: null },
  ]);
  await engine.run("people/add", {
    given_name: "Anna",
    family_name: "Lind",
    handles: [{ kind: "id", service: "Messenger", value: ANNA.id }],
  });

  const { conversation, messages } = await chat("t1");
  expect(conversation).toMatchObject({ title: "Anna Lind" });
  expect(messages[0]).toMatchObject({ from_name: "Anna Lind" });
  expect((await chat("t2")).conversation).toMatchObject({ title: "Anna Lind, Bo" });
  expect((await chat("t3")).conversation).toMatchObject({ title: "Climbing" });
});

test("an encrypted chat keeps what arrives, since Meta serves no history for it", async () => {
  const { engine, fake, chat, changes } = await setUp();
  fake.chat("e1", [ANNA], { encrypted: true });
  fake.said("e1", ANNA, "Sent before the helper was here", 60);
  await engine.job("messages-messenger/sync");

  fake.arrives("e1", ANNA, "Are you there?");
  expect(changes()).toBe(1);
  await engine.job("messages-messenger/sync");
  await engine.job("messages-messenger/sync");

  expect((await chat("e1")).messages.map(({ text }) => text)).toEqual(["Are you there?"]);
  expect(fake.asked.filter(({ method }) => method === "messages")).toEqual([]);
});

test("a reaction and a read receipt change a message already kept", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("e1", [ANNA], { encrypted: true });
  await engine.job("messages-messenger/sync");
  const mine = fake.arrives("e1", ME, "See you at eight");
  await engine.job("messages-messenger/sync");

  fake.emit("reaction", {
    conversation_id: "e1",
    message_id: mine.id ?? "",
    sender_id: ANNA.id,
    emoji: "❤️",
    at: new Date().toISOString(),
  });
  fake.emit("read", {
    conversation_id: "e1",
    reader_id: ANNA.id,
    read_at: new Date().toISOString(),
  });
  await engine.job("messages-messenger/sync");

  const [kept] = (await chat("e1")).messages;
  expect(kept?.reactions).toMatchObject([
    { from: { handle: ANNA.id, name: "Anna" }, from_me: false, kind: "❤️" },
  ]);
  expect(kept?.read_at).not.toBeNull();
});

test("a message Messenger can't carry says to open it in Messenger", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "", 5, { unsupported: true });

  await engine.job("messages-messenger/sync");

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual([UNSUPPORTED]);
});

test("a reply with a picture goes out through the helper, which gets the file in its folder", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "Photo?", 5);
  await engine.job("messages-messenger/sync");
  const { conversation } = await chat("t1");

  await engine.run("messages/send", {
    conversation: conversation?.id ?? "",
    text: "Here",
    files: [{ name: "beach.png", base64: Buffer.from("a picture").toString("base64") }],
  });
  await engine.job("messages-messenger/send");

  const sent = fake.asked.find(({ method }) => method === "send");
  expect(sent?.params).toMatchObject({ conversation_id: "t1", text: "Here" });
  expect(JSON.stringify(sent?.params.files)).toContain(join(fake.folder, "outgoing"));
  expect(readdirSync(join(fake.folder, "outgoing"))).toEqual([]);
  const messages = (await chat("t1")).messages;
  expect(messages.at(-1)).toMatchObject({ text: "Here", from_me: true, pending: null });
  expect(messages.at(-1)?.attachments[0]?.id).toBe("ref-0");
});

test("an attachment is fetched from the helper, and its file in the helper's folder is removed", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "", 5, {
    attachments: [{ id: "a1", kind: "image", type: "image/png", name: "cat.png", ref: "r1" }],
  });
  await engine.job("messages-messenger/sync");
  const [message] = (await chat("t1")).messages;
  const attachment = message?.attachments[0];

  const answer = await engine.run("messages-messenger/messagesAttachment", {
    account: "messenger",
    id: attachment?.id ?? "",
  });

  expect(answer).toMatchObject({
    kept: "here",
    file: { base64: Buffer.from("a picture").toString("base64"), media_type: "image/png" },
  });
  expect(existsSync(join(fake.folder, "r1.png"))).toBe(false);
});

test("a reply the person said no to is kept as refused by them", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  await engine.job("messages-messenger/sync");
  const { conversation } = await chat("t1");
  engine.refuse("messenger", "send", failureFrom("You said no.", "refused_by_person"));

  await engine.run("messages/send", { conversation: conversation?.id ?? "", text: "Here" });
  await engine.job("messages-messenger/send");

  const reply = (await chat("t1")).messages.find(({ text }) => text === "Here");
  expect(reply?.failed_because).toBe("refused_by_person");
});

test("a sync after Meta ended the login says why in the helper's own words", async () => {
  const { engine, fake, call } = await setUp();
  fake.chat("t1", [ANNA]);
  await engine.job("messages-messenger/sync");

  fake.logOut("Messenger signed you out. Sign in again to keep your chats coming.");
  await expect(engine.job("messages-messenger/sync")).rejects.toThrow();

  await expect(call("conversations", { limit: 1 })).rejects.toMatchObject({
    reason: "needs_login",
  });
  const [account] = await engine.collection("messages/accounts").query({});
  expect(account).toMatchObject({
    problem: "Messenger signed you out. Sign in again to keep your chats coming.",
    connectors: ["messenger"],
  });
});

test("a sync while Meta wants a security check says so in the helper's words, not as a sign-in", async () => {
  const { engine, fake, call } = await setUp();
  fake.chat("t1", [ANNA]);
  await engine.job("messages-messenger/sync");

  fake.needsPerson("Meta wants you to confirm it's you at facebook.com.");
  await expect(engine.job("messages-messenger/sync")).rejects.toThrow();

  const failed = await call("conversations", { limit: 1 }).then(
    () => null,
    (error: unknown) => error,
  );
  expect(failed).toBeInstanceOf(Error);
  expect(failed).not.toMatchObject({ reason: "needs_login" });
  const [account] = await engine.collection("messages/accounts").query({});
  expect(account?.problem).toBe("Meta wants you to confirm it's you at facebook.com.");
});

test("a failed sync keeps its words and the connector it read through", async () => {
  const { engine, fake } = await setUp();
  fake.chat("t1", [ANNA]);
  engine.refuse("messenger", "conversations", failureFrom("Sign in again.", "needs_login"));

  await expect(engine.job("messages-messenger/sync")).rejects.toThrow();

  const [account] = await engine.collection("messages/accounts").query({});
  expect(account).toMatchObject({ problem: "Sign in again.", connectors: ["messenger"] });
});

test("a sync that only timed out leaves the account without a problem", async () => {
  const { engine, fake } = await setUp();
  fake.chat("t1", [ANNA]);
  await engine.job("messages-messenger/sync");
  engine.refuse("messenger", "conversations", failureFrom("Too slow.", "timeout"));

  await expect(engine.job("messages-messenger/sync")).rejects.toThrow();

  const [account] = await engine.collection("messages/accounts").query({});
  expect(account?.problem).toBeNull();
});

test("earlier messages come from the helper's history, older than the ones asked before", async () => {
  const { engine, fake } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "First", 60);
  fake.said("t1", ANNA, "Second", 30);
  fake.said("t1", ANNA, "Third", 10);

  const { messages } = (await engine.run("messages-messenger/messagesOlder", {
    account: "messenger",
    conversation: "t1",
    before: new Date(Date.now() - 20 * 60_000).toISOString(),
    limit: 10,
  })) as { messages: { text: string }[] };

  expect(messages.map(({ text }) => text)).toEqual(["Second", "First"]);
});

test("a chat keeps its last line when a sync brings nothing new", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.chat("e1", [ANNA], { encrypted: true });
  fake.said("t1", ANNA, "Dinner on Friday?", 30);
  await engine.job("messages-messenger/sync");
  fake.arrives("e1", ANNA, "Are you there?");
  await engine.job("messages-messenger/sync");

  await engine.job("messages-messenger/sync");

  expect((await chat("t1")).conversation).toMatchObject({ last_text: "Dinner on Friday?" });
  expect((await chat("e1")).conversation).toMatchObject({ last_text: "Are you there?" });
});

test("a chat busier than one page since the last sync keeps every message", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  for (let minute = 300; minute > 0; minute -= 1) fake.said("t1", ANNA, `Line ${minute}`, minute);

  await engine.job("messages-messenger/sync");

  expect((await chat("t1")).messages).toHaveLength(300);
});

test("a read receipt stays when a later sync reads the chat again", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ME, "See you at eight", 2);
  await engine.job("messages-messenger/sync");

  fake.emit("read", {
    conversation_id: "t1",
    reader_id: ANNA.id,
    read_at: new Date().toISOString(),
  });
  await engine.job("messages-messenger/sync");
  fake.said("t1", ANNA, "Great", 0);
  await engine.job("messages-messenger/sync");

  const [mine] = (await chat("t1")).messages;
  expect(mine?.read_at).not.toBeNull();
});

test("a reply in an encrypted chat is kept from the helper's answer, before its echo arrives", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("e1", [ANNA], { encrypted: true });
  fake.arrives("e1", ANNA, "Hi");
  await engine.job("messages-messenger/sync");
  fake.noEchoes();
  const { conversation } = await chat("e1");

  await engine.run("messages/send", { conversation: conversation?.id ?? "", text: "Hello" });
  await engine.job("messages-messenger/send");

  const messages = (await chat("e1")).messages;
  expect(messages.map(({ text, pending }) => ({ text, pending }))).toEqual([
    { text: "Hi", pending: null },
    { text: "Hello", pending: null },
  ]);
});

test("asking for earlier messages twice goes on from where the first answer ended", async () => {
  const { engine, fake } = await setUp();
  fake.chat("t1", [ANNA]);
  for (let minute = 500; minute > 0; minute -= 1) fake.said("t1", ANNA, `Line ${minute}`, minute);
  const older = async (before: string) =>
    (await engine.run("messages-messenger/messagesOlder", {
      account: "messenger",
      conversation: "t1",
      before,
      limit: 150,
    })) as { messages: { text: string; sent_at: string }[] };

  const first = await older(new Date(Date.now() - 100.5 * 60_000).toISOString());
  const asked = fake.asked.length;
  const second = await older(first.messages.at(-1)?.sent_at ?? "");

  expect(first.messages[0]?.text).toBe("Line 101");
  expect(second.messages[0]?.text).toBe("Line 251");
  expect(second.messages.at(-1)?.text).toBe("Line 400");
  expect(fake.asked.slice(asked).every(({ params }) => params.before !== undefined)).toBe(true);
});

test("the person's own reaction in a chat's history is theirs", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "Cake!", 10, { reactions: [{ sender_id: ME.id, emoji: "😍" }] });
  fake.said("t1", ME, "On my way", 5);

  await engine.job("messages-messenger/sync");

  const [cake] = (await chat("t1")).messages;
  expect(cake?.reactions).toMatchObject([{ from: null, from_me: true, kind: "😍" }]);
});

test("a chat opens in Messenger at facebook.com/messages", async () => {
  const { engine } = await setUp();

  const answer = await engine.run("messages-messenger/messagesOpenChat", {
    account: "messenger",
    conversation: "200",
  });

  expect(answer).toEqual({ opened: true });
  expect(chatLink("200")).toBe("https://www.facebook.com/messages/t/200");
});

test("a sync with the Messenger connector gone marks the account gone", async () => {
  const { engine, fake } = await setUp();
  fake.chat("t1", [ANNA]);
  await engine.job("messages-messenger/sync");

  engine.disconnect("messenger");
  await engine.job("messages-messenger/sync");

  const [account] = await engine.collection("messages/accounts").query({});
  expect(account?.gone_at).not.toBeNull();
});

test("a sync leaves the person's other stdio connectors alone", async () => {
  const { engine, fake } = await setUp({ otherStdio: ["notes"] });
  fake.chat("t1", [ANNA]);

  await engine.job("messages-messenger/sync");

  const accounts = await engine.collection("messages/accounts").query({});
  expect(accounts.map(({ source_id, problem }) => ({ source_id, problem }))).toEqual([
    { source_id: "messenger", problem: null },
  ]);
  expect(engine.calls.filter(({ connector }) => connector === "notes")).toEqual([]);
});

test("a sync lists as many of the most recent chats as the chats setting says", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.chat("t2", [BO]);
  fake.said("t1", ANNA, "Older", 30);
  fake.said("t2", BO, "Newer", 10);

  await engine.set("messages-messenger/chats", 1);
  await engine.job("messages-messenger/sync");

  expect((await chat("t2")).conversation).toMatchObject({ title: "Bo" });
  expect((await chat("t1")).conversation).toBeUndefined();
});

test("a chats setting above the helper's page of 100 lists them all", async () => {
  const { engine, fake } = await setUp();
  for (let index = 0; index < 150; index += 1) {
    fake.chat(`t${index}`, [ANNA]);
    fake.said(`t${index}`, ANNA, "Hej", index + 1);
  }

  await engine.set("messages-messenger/chats", 150);
  await engine.job("messages-messenger/sync");

  expect(await engine.collection("messages/conversations").query()).toHaveLength(150);
});

test("raising kept_days brings in the older messages of a chat already synced", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "Forty days ago", 60 * 24 * 40);
  fake.said("t1", ANNA, "Today", 10);
  await engine.job("messages-messenger/sync");

  await engine.set("messages-messenger/kept_days", 60);

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual(["Forty days ago", "Today"]);
});

test("lowering kept_days drops older messages without reading the chats again", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "Ten days ago", 60 * 24 * 10);
  fake.said("t1", ANNA, "Today", 10);
  await engine.job("messages-messenger/sync");
  const readBefore = fake.asked.filter(({ method }) => method === "messages").length;

  await engine.set("messages-messenger/kept_days", 5);

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual(["Today"]);
  expect(fake.asked.filter(({ method }) => method === "messages")).toHaveLength(readBefore);
});

test("raising chats brings in a quiet chat's messages within the kept days", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.chat("t2", [BO]);
  fake.said("t1", ANNA, "Quiet for a while", 60 * 24 * 3);
  fake.said("t2", BO, "Busy", 10);
  await engine.set("messages-messenger/chats", 1);
  await engine.job("messages-messenger/sync");

  await engine.set("messages-messenger/chats", 2);

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual(["Quiet for a while"]);
});

test("a resync reads every chat over all the kept days again", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "Today", 10);
  await engine.job("messages-messenger/sync");
  fake.said("t1", ANNA, "Missed two days ago", 60 * 24 * 2);
  await engine.job("messages-messenger/sync");

  await engine.job("messages-messenger/resync");

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual([
    "Missed two days ago",
    "Today",
  ]);
});

test("a re-read of more kept days that was cut short is done by the next sync", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, "Forty days ago", 60 * 24 * 40);
  fake.said("t1", ANNA, "Today", 10);
  await engine.job("messages-messenger/sync");
  const allow = engine.refuse("messenger", "since", failureFrom("Too slow.", "timeout"));
  await engine.set("messages-messenger/kept_days", 60).catch(() => {});
  allow();

  await engine.job("messages-messenger/sync");

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual(["Forty days ago", "Today"]);
});

test("a quiet chat that comes into the listed chats brings its messages within the kept days", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.chat("t2", [BO]);
  fake.said("t1", ANNA, "Three days ago", 60 * 24 * 3);
  fake.said("t2", BO, "Busy", 20);
  await engine.set("messages-messenger/chats", 1);
  await engine.job("messages-messenger/sync");
  fake.said("t1", ANNA, "Back again", 10);

  await engine.job("messages-messenger/sync");

  expect((await chat("t1")).messages.map(({ text }) => text)).toEqual([
    "Three days ago",
    "Back again",
  ]);
});

async function reactable(reactions: { sender_id: string; emoji: string }[] = []) {
  const set = await setUp();
  set.fake.chat("t1", [ANNA]);
  const six = set.fake.said("t1", ANNA, "Six?", 10, { reactions });
  set.fake.said("t1", ME, "Let me think", 5);
  await set.engine.job("messages-messenger/sync");
  const [message] = (await set.chat("t1")).messages;
  const reacted = () => set.fake.asked.filter(({ method }) => method === "react");
  return { ...set, six, message: message?.id ?? "", reacted };
}

test("a reaction goes to Messenger as its emoji, and the message settles with it beside the others'", async () => {
  const { engine, chat, six, message, reacted } = await reactable([
    { sender_id: ANNA.id, emoji: "😂" },
  ]);

  await engine.run("messages/react", { message, kind: "love" });
  await engine.job("messages-messenger/sync");

  expect(reacted().map(({ params }) => params)).toEqual([
    { conversation_id: "t1", message_id: six.id, emoji: "❤️" },
  ]);
  const [kept] = (await chat("t1")).messages;
  expect(kept).toMatchObject({ pending: null, problem: null });
  expect(kept?.reactions).toMatchObject([
    { from: { handle: ANNA.id }, from_me: false, kind: "😂" },
    { from: null, from_me: true, kind: "❤️" },
  ]);
});

test("changing a reaction sends only the new one, and the message keeps only it", async () => {
  const { engine, chat, message, reacted } = await reactable([{ sender_id: ME.id, emoji: "👍" }]);

  await engine.run("messages/react", { message, kind: "😮" });
  await engine.job("messages-messenger/sync");

  expect(reacted().map(({ params }) => params.emoji)).toEqual(["😮"]);
  const [kept] = (await chat("t1")).messages;
  expect(kept).toMatchObject({
    pending: null,
    reactions: [{ from: null, from_me: true, kind: "😮" }],
  });
});

test("taking a reaction back sends an empty emoji, and the message keeps none of the person's", async () => {
  const { engine, chat, message, reacted } = await reactable([{ sender_id: ME.id, emoji: "❤️" }]);

  await engine.run("messages/react", { message, kind: "love", remove: true });
  await engine.job("messages-messenger/sync");

  expect(reacted().map(({ params }) => params.emoji)).toEqual([""]);
  const [kept] = (await chat("t1")).messages;
  expect(kept).toMatchObject({ pending: null, reactions: [] });
});

test("the person's reaction stays when someone reacts after it", async () => {
  const { engine, fake, chat, six, message } = await reactable();
  await engine.run("messages/react", { message, kind: "👍" });
  await engine.job("messages-messenger/sync");

  fake.emit("reaction", {
    conversation_id: "t1",
    message_id: six.id ?? "",
    sender_id: ANNA.id,
    emoji: "😂",
    at: new Date().toISOString(),
  });
  await engine.job("messages-messenger/sync");

  const [kept] = (await chat("t1")).messages;
  expect(kept?.reactions).toMatchObject([
    { from: null, from_me: true, kind: "👍" },
    { from: { handle: ANNA.id }, from_me: false, kind: "😂" },
  ]);
});

test("a reaction the person said no to stays waiting with why", async () => {
  const { engine, chat, message } = await reactable();
  engine.refuse("messenger", "react", failureFrom("You said no.", "refused_by_person"));

  await engine.run("messages/react", { message, kind: "love" });
  await engine.job("messages-messenger/sync");

  const [kept] = (await chat("t1")).messages;
  expect(kept).toMatchObject({
    pending: "update",
    problem: expect.any(String),
    reactions: [{ from: null, from_me: true, kind: "love", waiting: "add" }],
  });
});

test("the person's reaction stays when someone else's arrived just before it", async () => {
  const { engine, fake, chat, six, message } = await reactable();
  fake.emit("reaction", {
    conversation_id: "t1",
    message_id: six.id ?? "",
    sender_id: ANNA.id,
    emoji: "😂",
    at: new Date().toISOString(),
  });

  await engine.run("messages/react", { message, kind: "👍" });
  await engine.job("messages-messenger/sync");

  const [kept] = (await chat("t1")).messages;
  expect(kept).toMatchObject({ pending: null });
  expect(kept?.reactions).toMatchObject([
    { from: { handle: ANNA.id }, from_me: false, kind: "😂" },
    { from: null, from_me: true, kind: "👍" },
  ]);
});

const SHARED = "https://news.example/story";
const PICTURE = { id: "x1", kind: "image", type: "image/jpeg", name: "", ref: "preview-ref" };

test("a shared link is kept with its preview, and its picture is fetched from the helper", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, SHARED, 5, { link: { url: SHARED, title: "A story", picture: PICTURE } });

  await engine.job("messages-messenger/sync");
  const [message] = (await chat("t1")).messages;
  const answer = await engine.run("messages-messenger/messagesAttachment", {
    account: "messenger",
    id: message?.link_preview?.picture?.id ?? "",
  });

  expect(message).toMatchObject({
    text: SHARED,
    link_preview: { url: SHARED, picture: { id: "preview-ref", media_type: "image/jpeg" } },
  });
  expect(answer).toMatchObject({ kept: "here", file: { media_type: "image/png" } });
});

test("a shared link that arrives live keeps its preview, without a picture when Messenger sent none", async () => {
  const { engine, fake, chat } = await setUp();
  fake.chat("t1", [ANNA]);
  await engine.job("messages-messenger/sync");

  fake.arrives("t1", ANNA, `read this\n${SHARED}`, { link: { url: SHARED, title: "A story" } });
  await engine.job("messages-messenger/sync");

  expect((await chat("t1")).messages).toMatchObject([
    { text: `read this\n${SHARED}`, link_preview: { url: SHARED, picture: null } },
  ]);
});

test("earlier messages bring their shared link's preview", async () => {
  const { engine, fake } = await setUp();
  fake.chat("t1", [ANNA]);
  fake.said("t1", ANNA, SHARED, 60, { link: { url: SHARED, picture: PICTURE } });

  const { messages } = (await engine.run("messages-messenger/messagesOlder", {
    account: "messenger",
    conversation: "t1",
    before: new Date().toISOString(),
    limit: 10,
  })) as { messages: unknown[] };

  expect(messages).toMatchObject([
    { link_preview: { url: SHARED, picture: { id: "preview-ref", media_type: "image/jpeg" } } },
  ]);
});

test("a home that kept a shared link as its title reads it again with its preview", async () => {
  const sentAt = new Date(Date.now() - 60 * 60_000).toISOString();
  const { engine } = await setUp({
    given: (fake) => {
      fake.chat("t1", [ANNA]);
      fake.said("t1", ANNA, SHARED, 60, { link: { url: SHARED, title: "A story" } });
    },
    kept: {
      rows: {
        "messages/accounts": [
          {
            id: "kept",
            source: "messages-messenger",
            source_id: "messenger",
            title: "Messenger",
            synced_at: new Date().toISOString(),
          },
        ],
        "messages/conversations": [{ id: "anna", account: "kept", source_id: "t1" }],
        "messages/messages": [
          {
            account: "kept",
            conversation: "anna",
            source_id: "m1",
            from_me: false,
            text: "A story",
            sent_at: sentAt,
          },
        ],
      },
      stored: { before: "messages-messenger/link-previews", rows: {} },
    },
  });

  expect(await engine.collection("messages/messages").query()).toMatchObject([
    { source_id: "m1", text: SHARED, link_preview: { url: SHARED, picture: null } },
  ]);
});
