import { compose } from "./docker.js";

export default function tearDown(): void {
  if (process.env["KEEP_CONTAINERS"]) return;
  compose("down", "--volumes");
}
