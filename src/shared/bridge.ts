import { chmodSync, mkdirSync, lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { createLineReader, encodeLink, LINK_VERSION, parseLink, type LinkMessage } from "./link.ts";

const endpoint = (home: string) => join(home, "bridge", "zcode.sock");

// Only the single-instance lock owner may bind or remove the socket.
export function listenForZCode(home: string, receive: (msg: LinkMessage | undefined) => void, log: (line: string) => void, onPeers?: (count: number) => void) {
  const dir = join(home, "bridge");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) throw Error("invalid bridge directory");
  chmodSync(dir, 0o700);
  const path = endpoint(home);
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
  const clients = new Set<Socket>();
  const peers = new Set<Socket>();
  let focused: Socket | undefined;
  const server = createServer(socket => {
    clients.add(socket);
    let ready = false;
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      clients.delete(socket);
      if (peers.delete(socket)) onPeers?.(peers.size);
      if (focused === socket) {
        focused = undefined;
        deliver(undefined);
      }
    });
    function deliver(msg: LinkMessage | undefined) {
      try { receive(msg); } catch (error) { log(String(error)); }
    }
    socket.on("data", createLineReader(line => {
      const msg = parseLink(line);
      if (!msg) return;
      if (msg.type === "hello") {
        ready = msg.v === LINK_VERSION;
        if (!ready) socket.destroy();
        else { peers.add(socket); onPeers?.(peers.size); log("ZCode bridge connected"); }
      } else if (ready) {
        if (msg.type === "focus") focused = socket;
        deliver(msg);
      }
    }));
  });
  server.on("error", error => log(String(error)));
  server.listen(path);
  return () => {
    for (const client of clients) client.destroy();
    server.close();
  };
}

// No process ownership. Reconnect after pet restarts, replay focus but never old metrics.
export function connectPet(home: string, retryMs = 3000) {
  let current: Socket | undefined;
  let focus: LinkMessage | undefined;
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;
  function connect() {
    if (stopped) return;
    try {
      const socket = createConnection(endpoint(home));
      socket.unref();
      socket.on("error", () => socket.destroy());
      socket.on("connect", () => {
        if (stopped) return socket.destroy();
        socket.write(encodeLink({ type: "hello", v: LINK_VERSION }));
        if (focus) socket.write(encodeLink(focus));
      });
      socket.once("close", () => {
        current = undefined;
        if (!stopped) retry = setTimeout(connect, retryMs).unref();
      });
      current = socket;
    } catch {
      retry = setTimeout(connect, retryMs).unref();
    }
  }
  connect();
  return {
    send(msg: LinkMessage) {
      if (msg.type === "focus") focus = msg;
      if (current?.readyState === "open" && current.writable && current.writableLength < 65536)
        current.write(encodeLink(msg));
    },
    close() {
      stopped = true;
      clearTimeout(retry);
      current?.destroy();
    },
  };
}
