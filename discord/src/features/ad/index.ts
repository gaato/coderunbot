import {
  AttachmentBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SlashCommandBuilder,
  TextDisplayBuilder,
} from "discord.js";
import {
  failureContainer,
  SUCCESS_ACCENT,
} from "../../platform/discord/components.js";
import { getFixedT } from "../../shared/i18n.js";
import { renderTexToPng } from "../../shared/texRenderer.js";
import type {
  Feature,
  FeatureDependencies,
  OutgoingReply,
} from "../../types.js";
import {
  type Expression,
  ExpressionError,
  MAX_INPUT_LENGTH,
  parseExpression,
} from "./parser.js";
import { DerivativeWorker } from "./worker.js";

export function createAdFeature({
  logger,
}: Pick<FeatureDependencies, "logger">): Feature {
  const worker = new DerivativeWorker(logger);
  const command = new SlashCommandBuilder()
    .setName("ad")
    .setDescription("Calculate an arithmetic derivative")
    .setDescriptionLocalizations({ ja: "素微分を計算します" });
  command.addStringOption((option) =>
    option
      .setName("expression")
      .setDescription("A number or expression, e.g. 210 or 2^sqrt(2)")
      .setDescriptionLocalizations({ ja: "数または式（例 210、2^sqrt(2)）" })
      .setMaxLength(MAX_INPUT_LENGTH)
      .setRequired(true),
  );

  async function execute(
    input: string,
    locale: string,
  ): Promise<OutgoingReply> {
    const t = getFixedT(locale);
    const failure = (code: string): OutgoingReply => ({
      kind: "components-v2",
      components: [failureContainer(t(`ad.${code}`))],
    });
    let expression: Expression;
    try {
      expression = parseExpression(input);
    } catch (error) {
      if (error instanceof ExpressionError) {
        return failure(error.code);
      }
      throw error;
    }
    const result = await worker.calculate(expression);
    if ("error" in result) {
      return failure(result.error);
    }

    const png = await renderTexToPng(result.tex);
    const container = new ContainerBuilder()
      .setAccentColor(SUCCESS_ACCENT)
      .addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(
          new MediaGalleryItemBuilder()
            .setURL("attachment://ad.png")
            .setDescription(result.text),
        ),
      )
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(result.text),
      );
    return {
      kind: "components-v2",
      components: [container],
      files: [new AttachmentBuilder(png, { name: "ad.png" })],
    };
  }

  return {
    id: "ad",
    init: () => worker.start(),
    dispose: () => worker.dispose(),
    prefixCommands: [
      {
        name: "ad",
        execute: (_message, args, context) => execute(args, context.locale),
      },
    ],
    slashCommands: [
      {
        data: command,
        async execute(interaction, context) {
          if (!interaction.isChatInputCommand()) {
            return undefined;
          }
          await interaction.deferReply();
          return execute(
            interaction.options.getString("expression", true),
            context.locale,
          );
        },
      },
    ],
  };
}
