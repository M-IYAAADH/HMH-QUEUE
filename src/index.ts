import { Telegraf, Markup } from "telegraf";
import * as dotenv from "dotenv";
import { fetchQueue, QueueRoom } from "./api";
import { SessionStore, UserSession } from "./session";
import { formatQueueStatus, estimateWaitTime } from "./utils";

dotenv.config();

const bot = new Telegraf(process.env.BOT_TOKEN!);
const store = new SessionStore();

// ─── /start ───────────────────────────────────────────────────────────────────
bot.start((ctx) => {
  ctx.reply(
    `🏥 *HMH Queue Tracker*\n\nI'll notify you when your token is getting close and estimate your wait time.\n\n` +
      `Commands:\n` +
      `/track — Start tracking your queue token\n` +
      `/status — Check current queue status\n` +
      `/cancel — Stop tracking`,
    { parse_mode: "HTML" }
  );
});

// ─── /status — show all rooms ─────────────────────────────────────────────────
bot.command("status", async (ctx) => {
  const msg = await ctx.reply("⏳ Fetching queue...");
  const rooms = await fetchQueue();

  if (!rooms) {
    return ctx.telegram.editMessageText(
      ctx.chat.id,
      msg.message_id,
      undefined,
      "❌ Could not reach HMH queue API. Try again shortly."
    );
  }

  const text = formatQueueStatus(rooms);
  ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined, text, {
    parse_mode: "HTML",
  });
});

// ─── /track — multi-step registration ────────────────────────────────────────
bot.command("track", async (ctx) => {
  const userId = ctx.from.id;

  // Clear any existing session
  store.clear(userId);
  store.set(userId, { step: "awaiting_room" });

  const rooms = await fetchQueue();
  if (!rooms) {
    return ctx.reply("❌ Could not fetch room list right now. Try again.");
  }

  const buttons = rooms.map((r) =>
    Markup.button.callback(`Room ${r.roomNumber}`, `room_${r.roomNumber}`)
  );

  // 2 per row
  const rows: ReturnType<typeof Markup.button.callback>[][] = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  await ctx.reply(
    "Which room are you visiting?",
    Markup.inlineKeyboard(rows)
  );
});

// ─── Room selection callback ──────────────────────────────────────────────────
bot.action(/^room_(.+)$/, async (ctx) => {
  const userId = ctx.from!.id;
  const session = store.get(userId);
  if (!session || session.step !== "awaiting_room") return ctx.answerCbQuery();

  const roomNumber = ctx.match[1];
  store.set(userId, { ...session, step: "awaiting_token", room: roomNumber });

  await ctx.editMessageText(
    `Room <b>${roomNumber}</b> selected.\n\nWhat is <b>your token number</b>?`,
    { parse_mode: "HTML" }
  );
  ctx.answerCbQuery();
});

// ─── Token number input ───────────────────────────────────────────────────────
bot.on("text", async (ctx) => {
  const userId = ctx.from.id;
  const session = store.get(userId);

  if (!session || session.step !== "awaiting_token") return;

  const token = parseInt(ctx.message.text.trim());
  if (isNaN(token) || token < 1) {
    return ctx.reply("❌ Please send a valid token number (e.g. <b>47</b>)", {
      parse_mode: "HTML",
    });
  }

  const rooms = await fetchQueue();
  const room = rooms?.find((r) => r.roomNumber === session.room);

  if (!room) {
    return ctx.reply(`❌ Could not find room ${session.room}. Try /track again.`);
  }

  if (token <= room.currentToken) {
    return ctx.reply(
      `⚠️ Token <b>${token}</b> has already been called in Room <b>${session.room}</b> (current: ${room.currentToken}).\n\nPlease enter a future token number.`,
      { parse_mode: "HTML" }
    );
  }

  const updatedSession: UserSession = {
    step: "tracking",
    room: session.room,
    myToken: token,
    startToken: room.currentToken,
    startTime: Date.now(),
    tokenHistory: [{ token: room.currentToken, time: Date.now() }],
    notified: false,
    chatId: ctx.chat.id,
  };
  store.set(userId, updatedSession);

  const tokensAway = token - room.currentToken;
  await ctx.reply(
    `✅ <b>Tracking started!</b>\n\n` +
      `🏥 Room: <b>${session.room}</b>\n` +
      `🎫 Your token: <b>${token}</b>\n` +
      `📍 Current token: <b>${room.currentToken}</b>\n` +
      `⏳ Tokens ahead of you: <b>${tokensAway}</b>\n\n` +
      `I'll notify you when you're <b>5 tokens away</b> and send an ETA update every few minutes.\n\n` +
      `Use /cancel to stop tracking.`,
    { parse_mode: "HTML" }
  );
});

// ─── /cancel ──────────────────────────────────────────────────────────────────
bot.command("cancel", (ctx) => {
  const userId = ctx.from.id;
  const session = store.get(userId);

  if (!session || session.step !== "tracking") {
    return ctx.reply("You don't have an active tracking session.");
  }

  store.clear(userId);
  ctx.reply("✅ Tracking cancelled.");
});

// ─── Polling loop ─────────────────────────────────────────────────────────────
const POLL_INTERVAL = 20_000; // 20 seconds

async function pollQueue() {
  const sessions = store.getAllTracking();
  if (sessions.length === 0) return;

  const rooms = await fetchQueue();
  if (!rooms) return;

  for (const { userId, session } of sessions) {
    const room = rooms.find((r) => r.roomNumber === session.room);
    if (!room) continue;

    const current = room.currentToken;
    const myToken = session.myToken!;

    // Update token history for ETA calculation
    const history = session.tokenHistory ?? [];
    const lastEntry = history[history.length - 1];
    if (lastEntry.token !== current) {
      history.push({ token: current, time: Date.now() });
      // Keep only last 20 data points
      if (history.length > 20) history.shift();
    }

    store.set(userId, { ...session, tokenHistory: history });

    const tokensLeft = myToken - current;

    // Already called
    if (tokensLeft <= 0) {
      await bot.telegram.sendMessage(
        session.chatId!,
        `🔔 <b>Your token ${myToken} has been called!</b>\n\nHead to Room <b>${session.room}</b> now!`,
        { parse_mode: "HTML" }
      );
      store.clear(userId);
      continue;
    }

    const eta = estimateWaitTime(history, tokensLeft);
    const etaText = eta
      ? `⏱ Estimated wait: <b>${eta}</b>`
      : `⏱ Estimating wait time... (need more data)`;

    // Notify at 5 tokens away (once)
    if (tokensLeft <= 5 && !session.notified) {
      store.set(userId, { ...session, tokenHistory: history, notified: true });
      await bot.telegram.sendMessage(
        session.chatId!,
        `⚠️ <b>Almost your turn!</b>\n\n` +
          `🏥 Room: <b>${session.room}</b>\n` +
          `🎫 Your token: <b>${myToken}</b>\n` +
          `📍 Current token: <b>${current}</b>\n` +
          `🔢 Tokens ahead: <b>${tokensLeft}</b>\n` +
          `${etaText}\n\n` +
          `Please make your way to the room!`,
        { parse_mode: "HTML" }
      );
    }

    // Send ETA update every ~5 minutes if more than 5 away
    if (tokensLeft > 5) {
      const lastUpdate = session.lastEtaUpdate ?? 0;
      const fiveMinutes = 5 * 60 * 1000;
      if (Date.now() - lastUpdate >= fiveMinutes) {
        store.set(userId, {
          ...session,
          tokenHistory: history,
          lastEtaUpdate: Date.now(),
        });
        await bot.telegram.sendMessage(
          session.chatId!,
          `📊 <b>Queue Update</b>\n\n` +
            `🏥 Room: <b>${session.room}</b>\n` +
            `🎫 Your token: <b>${myToken}</b>\n` +
            `📍 Current token: <b>${current}</b>\n` +
            `🔢 Tokens ahead: <b>${tokensLeft}</b>\n` +
            `${etaText}`,
          { parse_mode: "HTML" }
        );
      }
    }
  }
}

setInterval(pollQueue, POLL_INTERVAL);

// ─── Launch ───────────────────────────────────────────────────────────────────
bot.launch().then(() => {
  console.log("🤖 HMH Queue Bot is running...");
});

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
