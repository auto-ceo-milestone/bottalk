import os
"""Galaxy Bird Compose layout and scrcpy 5.0.1 clipboard input."""
from pathlib import Path
import re
import secrets
import socket
import struct
import subprocess
import time
import xml.etree.ElementTree as ET

from device_bridge import DeviceBridge, DeviceError
from native_input import center, folded

SERVER = Path("/opt/homebrew/share/scrcpy/scrcpy-server")
PACKAGE = "com.naver.nep"


def read_screen(xml):
    root = ET.fromstring(xml[:xml.index(b"</hierarchy>") + 12])
    nodes = [n for n in root.iter("node") if n.get("package") == PACKAGE]
    fields = [n for n in nodes if n.get("class", "").endswith("EditText")]
    if not fields and any("로그인" in (n.get("text","")+n.get("content-desc","")) for n in nodes):
        raise DeviceError("login_required")
    if not fields and any(n.get("text") == "인터넷 연결을 확인한 후 다시 시도해 주세요" for n in nodes):
        raise DeviceError("bird_network_error")
    if len(fields) != 1 or not any(n.get("text") == "버드" for n in nodes):
        raise DeviceError("device_composer_unavailable")
    field = fields[0]
    send = next((n for n in nodes if n.get("content-desc") == "보내기"), None)
    width = int(re.findall(r"\d+", root[0].get("bounds"))[2])
    turns = []
    for panel in nodes:
        if panel.get("scrollable") != "true":
            continue
        for row in panel:
            if not len(row):
                continue
            texts = [n for n in row.iter("node") if n.get("text") and n.get("class","").endswith("TextView")]
            if not texts:
                continue
            # Compose uses a full-width container. Its inner bubble is aligned left or right.
            x = int(re.findall(r'\d+', row[0].get("bounds"))[0])
            turns.append(("assistant" if x < 0.1 * width else "user",
                          "\n".join(n.get("text") for n in texts)))
        break
    return dict(field=center(field.get("bounds")), focused=field.get("focused") == "true",
                value=field.get("text",""), send=center(send.get("bounds")) if send is not None else None,
                busy=any(n.get("content-desc") in ("중지","답변 중지","생성 중지","보내기 중지","응답 중지") or n.get("class","").endswith("ProgressBar") for n in nodes),
                turns=turns)


class Galaxy(DeviceBridge):
    def check_installation(self):
        if not SERVER.is_file() or b"package:com.naver.nep" not in self._adb_cmd("shell","pm","list","packages","--user","current",PACKAGE).splitlines():
            raise DeviceError("device_app_not_installed")

    def screen(self):
        self.foreground()
        xml = self._adb_cmd("exec-out", "uiautomator", "dump", "/dev/tty")
        if b"</hierarchy>" not in xml:
            raise DeviceError("device_unavailable")
        return read_screen(xml)

    def foreground(self):
        if not any(b"mCurrentFocus=" in line and b" com.naver.nep/" in line for line in self._adb_cmd("shell","dumpsys","window").splitlines()):
            raise DeviceError("device_app_not_running")

    def status(self):
        s = self.screen()
        ready = bool(s["field"] and s["send"] and not s["value"] and not s["busy"])
        return {"ready": ready, "code": "ready" if ready else "device_composer_unavailable"}

    def paste(self, text):
        scid = f"{secrets.randbits(31):08x}"
        jar = f"/data/local/tmp/bottalk-{scid}.jar"
        port = process = None
        try:
            self._adb_cmd("push", str(SERVER), jar)
            port = int(self._adb_cmd("forward","tcp:0","localabstract:scrcpy_"+scid))
            process = subprocess.Popen(["adb","-s",self.target.adb_serial,"shell",f"CLASSPATH={jar}",
                "app_process","/","com.genymobile.scrcpy.Server","5.0.1",f"scid={scid}",
                "video=false","audio=false","tunnel_forward=true","power_on=false","cleanup=false",
                "clipboard_autosync=false","send_device_meta=false"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            for _ in range(25):
                time.sleep(0.12)
                if process.poll() is not None:
                    break
                with socket.create_connection(("127.0.0.1",port),timeout=3) as conn:
                    if conn.recv(1) != b"\x00":
                        continue
                    self.foreground()
                    raw = text.encode()
                    conn.sendall(struct.pack(">BQBI",9,1,1,len(raw))+raw)
                    if conn.recv(9, socket.MSG_WAITALL) != struct.pack(">BQ",1,1):
                        raise DeviceError("device_protocol_error")
                    time.sleep(.4)
                    return
            raise DeviceError("device_unavailable")
        finally:
            if process:
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    process.terminate()
            if port:
                self._adb_cmd("forward","--remove",f"tcp:{port}")
            self._adb_cmd("shell","rm","-f",jar)

    def tap(self, point):
        self.foreground()
        self._adb_cmd("shell","input","tap",*map(str,point))

    def ask(self, job_id, prompt, wait=120):
        with self._turn():
            claim = self.state_dir / (".sent-" + job_id)
            if claim.exists():
                return "uncertain", None
            screen = self.screen()
            if screen["value"] or screen["busy"]:
                return "failed", None
            if not screen["focused"]:
                self.tap(screen["field"])
                time.sleep(.6)
                screen = self.screen()
            if not screen["focused"] or screen["value"]:
                return "failed", None
            self.paste(prompt)
            filled = self.screen()
            if filled["value"] != prompt or not filled["send"]:
                return "failed", None
            claim.touch(mode=0o600, exist_ok=False)
            self.tap(filled["send"])
            try:
                return self.wait_reply(prompt, wait)
            except (DeviceError, OSError, ValueError, ET.ParseError):
                return "uncertain", None

    def wait_reply(self, prompt, wait):
        end = time.monotonic()+wait
        prior = None
        marker = re.search(r"답변 맨 끝에 (#[a-f0-9]{10}) ", prompt)
        while time.monotonic()<end:
            try:
                screen = self.screen()
            except DeviceError as error:
                if error.code != "device_unavailable":
                    raise
                time.sleep(1)
                continue
            rows = screen["turns"]
            parts = []
            for role, text in rows:
                if role != "assistant":
                    break
                parts.append(text)
            answer = "\n".join(parts).strip()
            linked = len(rows)>len(parts) and rows[len(parts)][0]=="user" and folded(rows[len(parts)][1])==folded(prompt)
            tagged = marker and answer.endswith(marker[1]) and (
                len(parts)==len(rows) or (rows[len(parts)][0]=="user" and marker[1] in rows[len(parts)][1]))
            if not screen["busy"] and not screen["value"] and (linked or tagged):
                if marker:
                    answer = answer.removesuffix(marker[1]).rstrip()
                if prior == answer and answer.strip():
                    return "completed", answer
                prior = answer
            else:
                prior = None
            time.sleep(.35 if prior else .85)
        return "uncertain", None


class BirdEmulator(Galaxy):
    """Only operate on the dedicated local AVD, even with a physical phone attached."""

    def check_installation(self):
        if not re.fullmatch(r"emulator-[0-9]+", self.target.adb_serial or "") or self.target.adb_serial != os.getenv("BOTTALK_BIRD_SERIAL"):
            raise DeviceError("invalid_device_binding")
        name = self._adb_cmd("emu", "avd", "name").splitlines()
        if not name or name[0] != b"BotTalk_Bird":
            raise DeviceError("invalid_device_binding")
        super().check_installation()
        self._adb_cmd("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        try:
            self.foreground()
        except DeviceError as exc:
            if exc.code != "device_app_not_running":
                raise
            self._adb_cmd("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
            time.sleep(2)
            self.foreground()

    def status(self):
        try:
            return super().status()
        except DeviceError as exc:
            if exc.code != "bird_network_error":
                raise
        # Restart only the dedicated emulator's failed launch, never a pending send.
        self.foreground()
        self._adb_cmd("shell", "am", "start", "-S", "-W", "-n", PACKAGE + "/.MainActivity", timeout=25)
        time.sleep(4)
        return super().status()
