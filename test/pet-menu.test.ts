import assert from "node:assert/strict";
import { test } from "node:test";
import { PET_SIZES, petMenuTemplate, type PetMenuActions } from "../src/app/pet-menu.ts";
import { resolvePet, type PetSpec, type ResolvedPet } from "../src/shared/pet.ts";

/** What the tests read of a menu's items. */
interface Item {
  label?: string;
  type?: string;
  checked?: boolean;
  submenu?: Item[];
  click?: () => void;
}

const menu = (settings: ResolvedPet, record: PetMenuActions, linked = true): Item[] => petMenuTemplate(settings, record, linked) as unknown as Item[];
const labels = (items: Item[]): unknown[] => items.map((item) => item.label ?? item.type);
const switches = (items: Item[]) => items.filter((item) => item.type === "checkbox").map((item) => item.checked);

function actions() {
  const done: string[] = [];
  const record: PetMenuActions = {
    toggle: (patch: PetSpec) => done.push(`toggle ${JSON.stringify(patch)}`),
    resize: (scale: number) => done.push(`resize ${scale}`),
    openSettings: () => done.push("open"),
    quit: () => done.push("quit"),
  };
  return { done, record };
}

const item = (items: Item[], label: string) => items.find((entry) => entry.label === label)!;

test("the menu tells the settings as they are now, under the same headings whether it is the tray's or hers", () => {
  const { record, done } = actions();
  const shown = resolvePet({ enabled: true, desktop: true, scale: 1.1 }, true, true) as ResolvedPet;
  const items = menu(shown, record);
  assert.deepEqual(labels(items), ["隐藏桌宠", "大小", "显示速度", "说话", "允许截图", "separator", "打开设置文件夹", "退出（随 ZCode 下次启动再出现）"]);
  assert.deepEqual(switches(items), [true, true, true], "speed, speech and screenshots are on unless turned off");
  assert.equal(menu(shown, record, false).at(-1)!.label, "退出", "started on its own, she just quits");
  const sizes = item(items, "大小").submenu!;
  assert.deepEqual(sizes.map((size) => size.label), PET_SIZES.map(([label]) => label));
  assert.deepEqual(sizes.filter((size) => size.checked).map((size) => size.label), ["小"], "the size she has now");

  const hidden = resolvePet({ enabled: false, desktop: true, scale: 1.1, tps: false, bubble: false, capture: false }, true, true) as ResolvedPet;
  const turned = menu(hidden, record);
  assert.equal(turned[0]!.label, "显示桌宠");
  assert.deepEqual(switches(turned), [false, false, false]);
  assert.deepEqual(done, [], "built without doing anything");
});

test("each item does what it says, with the setting it shows", () => {
  const { record, done } = actions();
  const shown = resolvePet({ enabled: true, desktop: true, scale: 1.1, capture: false }, true, true) as ResolvedPet;
  const items = menu(shown, record);
  for (const label of ["允许截图", "允许截图", "说话", "隐藏桌宠", "打开设置文件夹", "退出（随 ZCode 下次启动再出现）"]) item(items, label).click!();
  assert.deepEqual(done, ['toggle {"capture":true}', 'toggle {"capture":true}', 'toggle {"bubble":false}', 'toggle {"enabled":false}', "open", "quit"]);
  done.length = 0;
  item(item(items, "大小").submenu!, "大").click!();
  item(item(items, "大小").submenu!, "中（默认）").click!();
  assert.deepEqual(done, ["resize 2", "resize 1.5"], "a size is kept, not a switch");

  // A menu built after a switch tells the new state, and offers to switch it back.
  const hidden = resolvePet({ enabled: false, desktop: true, tps: true }, true, true) as ResolvedPet;
  done.length = 0;
  const turned = menu(hidden, record);
  assert.deepEqual(switches(turned), [true, true, true]);
  item(turned, "显示桌宠").click!();
  item(turned, "显示速度").click!();
  assert.deepEqual(done, ['toggle {"enabled":true}', 'toggle {"tps":false}']);
});

test("login toggle reads system state and switches both ways", () => {
  let enabled = false;
  const { record } = actions();
  record.login = { enabled: () => enabled, set: value => { enabled = value; } };
  const shown = resolvePet({enabled:true,desktop:true}, true, true) as ResolvedPet;
  const login = () => item(menu(shown, record, false), "登录时自动启动");
  assert.equal(login().checked,false);
  login().click!();
  assert.equal(login().checked,true);
  login().click!();
  assert.equal(enabled,false);
});
