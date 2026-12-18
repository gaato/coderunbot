import { EventEmitter } from "node:events";
import {
  AttachmentBuilder,
  type Client,
  ContainerBuilder,
  Events,
  type REST,
} from "discord.js";
import sharp from "sharp";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { getBotProfile } from "../../config.js";
import type { ErrorPresenter } from "../../platform/discord/errorPresenter.js";
import {
  ReplyCoordinator,
  type ReplyPayload,
  type ReplyTransport,
} from "../../platform/discord/replyCoordinator.js";
import { DiscordRouter } from "../../platform/discord/router.js";
import { createLogger } from "../../shared/logger.js";
import type { UsageStats } from "../../shared/usageStats.js";
import { createAdFeature } from "./index.js";

function container(reply: ReplyPayload) {
  const component = reply.components[0];
  expect.assert(component instanceof ContainerBuilder);
  return component.toJSON().components;
}

function setup() {
  const logger = createLogger({ enabled: false });
  const feature = createAdFeature({ logger });
  onTestFinished(() => feature.dispose?.());
  const client = new EventEmitter();
  const send = vi
    .fn<ReplyTransport["send"]>()
    .mockResolvedValue({ edit: vi.fn(), delete: vi.fn() });
  const edit = vi.fn<ReplyTransport["edit"]>().mockResolvedValue(undefined);
  const recordCommand = vi.fn();
  const present = vi.fn();
  new DiscordRouter({
    client: client as unknown as Client,
    rest: {} as REST,
    profile: getBotProfile("gaato-bot"),
    features: [feature],
    replyCoordinator: new ReplyCoordinator(100, {
      send,
      edit,
      delete: vi.fn(),
    }),
    errorPresenter: { present } as unknown as ErrorPresenter,
    usageStats: { recordCommand } as unknown as UsageStats,
    logger,
  }).bind();
  const waitFor = async (count: number) => {
    await vi.waitFor(() => expect(recordCommand).toHaveBeenCalledTimes(count), {
      timeout: 15_000,
    });
    expect(present).not.toHaveBeenCalled();
  };
  feature.init?.();
  return { client, send, edit, waitFor, recordCommand };
}

describe("arithmetic derivative Discord commands", () => {
  it("registers ad only on gaato bot", () => {
    const feature = createAdFeature({
      logger: createLogger({ enabled: false }),
    });
    expect(getBotProfile("coderunbot").features).not.toContain(feature.id);
    expect(getBotProfile("gaato-bot").features).toContain(feature.id);
    expect(feature.slashCommands?.[0]?.data.toJSON()).toMatchObject({
      name: "ad",
      options: [{ name: "expression", required: true, max_length: 512 }],
    });
  });

  it("delivers one image with a plain copyable answer and follows consecutive edits", async () => {
    const { client, send, edit, waitFor, recordCommand } = setup();
    const message = (input: string) => ({
      id: "source",
      author: { id: "user", bot: false },
      content: `)ad ${input}`,
      inGuild: () => false,
      channel: {},
    });
    client.emit(Events.MessageCreate, message("210"));
    await waitFor(1);
    expect(recordCommand).toHaveBeenCalledWith("prefix", "ad", "ok");
    const first = send.mock.calls[0]?.[1];
    expect.assert(first);
    expect(first.kind).toBe("components-v2");
    expect(container(first)).toMatchObject([
      { items: [{ media: { url: "attachment://ad.png" } }] },
      { content: "247" },
    ]);
    expect(JSON.stringify(first.components[1])).toContain("delete:user");
    const file = first.files?.[0];
    expect.assert(
      file instanceof AttachmentBuilder && Buffer.isBuffer(file.attachment),
    );
    expect(file.name).toBe("ad.png");
    expect((await sharp(file.attachment).metadata()).format).toBe("png");

    client.emit(Events.MessageUpdate, message("210"), message("1+i"));
    client.emit(Events.MessageUpdate, message("1+i"), message("1/0"));
    await waitFor(3);
    expect(edit).toHaveBeenCalledTimes(1);
    const invalid = edit.mock.calls[0]?.[1];
    expect.assert(invalid);
    expect(container(invalid)).toMatchObject([
      { content: expect.stringContaining("0 で割る") },
    ]);
    expect(invalid.files).toBeUndefined();
    expect(invalid.replaceAttachments).toBe(true);

    client.emit(Events.MessageUpdate, message("1/0"), message("2^√2"));
    await waitFor(4);
    const latest = edit.mock.calls[1]?.[1];
    expect.assert(latest);
    expect(container(latest)[1]).toMatchObject({
      content: "sqrt(2) * 2^(sqrt(2))/2",
    });
    expect(send).toHaveBeenCalledTimes(1);
  }, 25_000);

  it("defers slash calculations and distinguishes undetermined from unsupported", async () => {
    const { client, send, waitFor, recordCommand } = setup();
    const deferReply = vi.fn().mockResolvedValue(undefined);
    const slash = (input: string) =>
      client.emit(Events.InteractionCreate, {
        commandName: "ad",
        isAutocomplete: () => false,
        isChatInputCommand: () => true,
        inGuild: () => false,
        user: { id: "user" },
        locale: "en-US",
        deferReply,
        options: {
          getString: (name: string) =>
            name === "expression" ? input : undefined,
        },
      });
    slash("e");
    expect(deferReply).toHaveBeenCalledOnce();
    await waitFor(1);
    slash("1+2^√2");
    await waitFor(2);
    slash("1+i");
    await waitFor(3);
    expect(recordCommand).toHaveBeenCalledWith("slash", "ad", "ok");
    expect(
      send.mock.calls.map(([, reply]) => container(reply).at(-1)),
    ).toMatchObject([
      { content: expect.stringContaining("not uniquely determined") },
      { content: expect.stringContaining("can't compute") },
      { content: "(1 + i)/4" },
    ]);
  }, 25_000);
});
