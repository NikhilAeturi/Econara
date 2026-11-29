"use client";

import { useEffect, useRef, useState } from "react";
import type { FileAppResult } from "./app-console-types";

const protocol = "econara.app.v1";

type ReadSelection = () => Promise<FileAppResult["result"]>;
type Session = {
  challenge: string;
  origin: string;
  frameWindow: Window;
  port?: MessagePort;
  selection?: ReadSelection;
  selectionEpoch: number;
};

export function useAppFrame() {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const current = useRef<Session>(null);
  const [connected, setConnected] = useState(false);

  function clear() {
    current.current?.port?.close();
    current.current = null;
    setConnected(false);
  }

  function ready(origin?: string) {
    clear();
    const frameWindow = frameRef.current?.contentWindow;
    if (!origin || !frameWindow) return;
    const challenge = crypto.randomUUID();
    current.current = { challenge, origin, frameWindow, selectionEpoch: 0 };
    frameWindow.postMessage({ protocol, type: "connect", challenge }, origin);
  }

  useEffect(() => {
    function connect(event: MessageEvent) {
      const session = current.current;
      const data = event.data;
      if (!session || session.port || event.origin !== session.origin || event.source !== session.frameWindow ||
          data?.protocol !== protocol || data.type !== "ready" || data.challenge !== session.challenge) return;

      const channel = new MessageChannel();
      const port = channel.port1;
      session.port = port;
      port.onmessage = async ({ data }) => {
        if (current.current !== session || data?.protocol !== protocol || data.type !== "inspect-file-version" ||
            typeof data.requestId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(data.requestId)) return;
        const { requestId } = data;
        const request = session.selection;
        session.selection = undefined;
        const epoch = session.selectionEpoch;
        if (!request) {
          port.postMessage({ protocol, type: "action-error", requestId, code: "selection_required" });
          return;
        }
        try {
          const result = await request();
          if (current.current === session && session.selectionEpoch === epoch) {
            const { fileId, version, contentSha256 } = result;
            port.postMessage({ protocol, type: "file-version-result", requestId, result: { fileId, version, contentSha256 } });
          }
        } catch {
          if (current.current === session && session.selectionEpoch === epoch) {
            port.postMessage({ protocol, type: "action-error", requestId, code: "action_denied" });
          }
        }
      };
      session.frameWindow.postMessage({ protocol, type: "channel", challenge: session.challenge }, session.origin, [channel.port2]);
      setConnected(true);
    }

    window.addEventListener("message", connect);
    return () => {
      window.removeEventListener("message", connect);
      current.current?.port?.close();
      current.current = null;
    };
  }, []);

  function permit(selection: ReadSelection) {
    const session = current.current;
    if (!session?.port) return false;
    session.selectionEpoch++;
    session.selection = selection;
    session.port.postMessage({ protocol, type: "selection-ready" });
    return true;
  }

  function cancel() {
    const session = current.current;
    if (session) {
      session.selectionEpoch++;
      session.selection = undefined;
    }
  }

  return { frameRef, ready, clear, connected, permit, cancel };
}

export type AppFrame = Pick<ReturnType<typeof useAppFrame>, "connected" | "permit" | "cancel">;
