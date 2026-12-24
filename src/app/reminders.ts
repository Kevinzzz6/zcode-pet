import { Notification, type WebContents } from "electron";
import type { Notice, Rules } from "../shared/preferences.ts";

export function reminderText(batch: Notice[]) {
  const first = batch[0];
  if (!first) return "Agent Pet\n提醒已就绪";
  const name = Array.from(first.agent).length > 12 ? Array.from(first.agent).slice(0, 10).join("") + "…" : first.agent;
  if (batch.length > 1) return "Agent Pet\n" + batch.length + " 条新提醒";
  const duration = first.minutes < 60 ? first.minutes + " 分钟" : Math.floor(first.minutes / 60) + " 小时";
  return (
    name +
    "\n" +
    (first.kind === "failed" ? "任务失败" : first.kind === "waiting" ? "已等待 " + duration : "已完成 · " + duration)
  );
}
export function reminders(
  contents: () => WebContents | null | undefined,
  open: () => void,
  log: (message: string) => void,
) {
  let current: Notification | undefined;
  let error = "";
  function deliver(batch: Notice[], rules: Rules) {
    const message = reminderText(batch);
    const page = contents();
    const bubble = rules.bubble && !!page && !page.isDestroyed() && !page.isLoadingMainFrame();
    if (bubble) page.send("pet:notice", message);
    let system = false;
    if (rules.system && Notification.isSupported()) {
      try {
        const [title, body] = message.split("\n");
        current = new Notification({ title: "Agent Pet · " + title, body, silent: true });
        current.on("click", open);
        current.on("failed", () => {
          error = "系统通知发送失败，请检查 macOS 通知设置";
          log("notification failed");
        });
        error = "";
        current.show();
        system = true;
      } catch {
        error = "系统通知暂时不可用";
      }
    }
    if (!bubble && !system) throw Error("请先显示桌宠或开启系统通知");
    return bubble ? (system ? "气泡已显示，已请求系统通知" : "已发送桌宠气泡") : "已请求系统通知";
  }
  return { deliver, error: () => error };
}
