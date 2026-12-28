import { compose } from "./docker.js";

export default function setUp(): void {
  compose("down", "--volumes", "--remove-orphans");
  compose("build");
  compose("up", "--detach", "--wait");
}
