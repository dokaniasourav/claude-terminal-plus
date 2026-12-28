import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures.js";

test("has no detectable accessibility problems", async ({ terminal, page }) => {
  const findProblems = async (): Promise<string[]> => {
    const { violations } = await new AxeBuilder({ page }).exclude("iframe").analyze();
    return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join()}`);
  };
  expect(await findProblems()).toEqual([]);
  await terminal.openNewTabMenu();
  expect(await findProblems()).toEqual([]);
  await page.getByRole("button", { name: "Claude in a folder" }).click();
  await expect(terminal.dialog).toBeVisible();
  expect(await findProblems()).toEqual([]);
});
