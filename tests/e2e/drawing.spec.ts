import { expect, test, type TerminalPage } from "./fixtures.js";

const FIRST_TEXT_ROW_Y = 14;

async function drawnWidthRatio(terminal: TerminalPage): Promise<number> {
  const screenshot = await terminal.page.locator("#terminals").screenshot();
  return terminal.page.evaluate(
    async ({ base64, firstTextRowY }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas");
      context.drawImage(image, 0, 0);
      const firstTextRow = Math.round(firstTextRowY * window.devicePixelRatio);
      const { data } = context.getImageData(0, firstTextRow, canvas.width, 1);
      let rightmostBrightPixel = 0;
      for (let index = 0; index < data.length; index += 4) {
        const [red = 0, green = 0, blue = 0] = data.subarray(index, index + 3);
        if (red + green + blue > 300) rightmostBrightPixel = index / 4;
      }
      return rightmostBrightPixel / canvas.width;
    },
    { base64: screenshot.toString("base64"), firstTextRowY: FIRST_TEXT_ROW_Y },
  );
}

test("text is drawn at the right size in every tab, also after switching", async ({ terminal }) => {
  await terminal.createTab("Shell");
  await terminal.createTab("Shell");
  const fillHalfOfTheWidth = "clear; printf '█%.0s' $(seq $((COLUMNS / 2))); read";
  for (const name of ["Shell 1", "Shell 2"]) {
    await terminal.tab(name).locator(".tab-name").click();
    await terminal.typeLine(fillHalfOfTheWidth);
    await terminal.expectText(/^█+$/m);
  }
  for (const name of ["Shell 1", "Shell 2", "Shell 1"]) {
    await terminal.tab(name).locator(".tab-name").click();
    await expect.poll(async () => drawnWidthRatio(terminal)).toBeCloseTo(0.5, 1);
  }
});
