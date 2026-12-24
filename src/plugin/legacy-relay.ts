// An already loaded 0.2.1 extension may restart its child before ZCode next
// reloads extensions. Consume that child's stdin without creating a pet window.
import { app } from "electron";
import { petHome } from "../app/home.ts";
import { connectPet } from "../shared/bridge.ts";
import { createLineReader, parseLink } from "../shared/link.ts";

if (!process.argv.includes("--link")) app.exit(0);
else {
  app.dock?.hide();
  const bridge = connectPet(petHome());
  const read = createLineReader(line => {
    const event = parseLink(line);
    if (event && event.type !== "hello") bridge.send(event);
  });
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", read);
  const stop = () => { bridge.close(); app.exit(0); };
  process.stdin.once("end", stop);
  process.stdin.once("error", stop);
}
