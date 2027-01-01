"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNostrContext } from "@/lib/nostr/NostrContext";
import { getAllRelays } from "@/lib/nostr/getAllRelays";
import {
  DEFAULT_REMOTE_PERMISSIONS,
  getNip46PairingRelays,
  rememberNostrConnectClientKey,
} from "@/lib/nostr/remoteSigner";
import {
  LoginType,
  checkType,
  isRemoteSignerUri,
  normalizePastedRemoteToken,
} from "@/lib/utils";

import { Html5Qrcode } from "html5-qrcode";
import { Camera, Puzzle, Scan, Shield, X } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { generatePrivateKey, getPublicKey, nip05, nip19 } from "nostr-tools";
import { QRCodeSVG } from "qrcode.react";

export default function Login() {
  const { setAuthor, remoteSigner, defaultRelays } = useNostrContext();
  const router = useRouter();

  const inputRef = useRef<HTMLInputElement>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [autoLoginAttempted, setAutoLoginAttempted] = useState(false);
  // Use state for NIP-07 detection to prevent hydration mismatch
  const [hasNip07, setHasNip07] = useState(false);
  const [mounted, setMounted] = useState(false);

  // Check for NIP-07 extension after mount (prevents hydration mismatch)
  useEffect(() => {
    setMounted(true);
    setHasNip07(
      typeof window !== "undefined" && typeof window.nostr !== "undefined"
    );
  }, []);

  const [remoteModalOpen, setRemoteModalOpen] = useState(false);
  const [remoteToken, setRemoteToken] = useState("");
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [showQRScanner, setShowQRScanner] = useState(false);
  const [showPairingQR, setShowPairingQR] = useState(false);
  const [generatedNostrConnect, setGeneratedNostrConnect] = useState("");
  /** Latest nostrconnect URI from Show QR (state can lag one frame behind Pair & Login). */
  const latestNostrConnectRef = useRef("");
  const qrScannerRef = useRef<Html5Qrcode | null>(null);
  const qrScanAreaRef = useRef<HTMLDivElement>(null);

  const requestCameraAccess = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices) {
      throw new Error("Camera API not available in this browser");
    }
    if (!navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera access is not supported on this browser");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
    });
    // We only need the permission grant here; Html5Qrcode opens its own stream.
    stream.getTracks().forEach((track) => track.stop());
  }, []);

  // TODO : setAuthor needs to be tweaked (don't remove but tweak *_*)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoginError(null);
    try {
      await handleLogin();
    } catch (error: any) {
      console.error("[Login] Sign in failed:", error);
      setLoginError(error?.message || "Sign in failed");
    }
  };

  const runRemoteConnect = useCallback(
    async (tokenToUse: string) => {
      if (!remoteSigner) {
        setRemoteError(
          "Remote signer manager not ready yet. Please try again in a moment."
        );
        return;
      }
      const token = normalizePastedRemoteToken(tokenToUse);
      if (!token) {
        setRemoteError("Paste a bunker:// or nostrconnect:// token.");
        return;
      }
      if (
        token.startsWith("nostr+walletconnect://") ||
        token.startsWith("nostr+walletconnect:")
      ) {
        setRemoteError(
          "That is an NWC payment URI (nostr+walletconnect://), not a login token. Paste it under Settings → Account → NWC Send/Recv. For Amber login use bunker:// or nostrconnect:// (Pair Remote Signer)."
        );
        return;
      }
      setRemoteBusy(true);
      setRemoteError(null);
      try {
        const result = await remoteSigner.connect(token);
        if (result?.npub && setAuthor) {
          setAuthor(result.npub);
        } else {
          const session = remoteSigner?.getSession();
          if (session?.userPubkey && setAuthor) {
            const npub = nip19.npubEncode(session.userPubkey);
            setAuthor(npub);
          } else {
            throw new Error(
              "Remote signer paired but no public key was returned."
            );
          }
        }
        setRemoteBusy(false);
        setRemoteModalOpen(false);
        setRemoteToken("");
        setGeneratedNostrConnect("");
        setShowPairingQR(false);
        latestNostrConnectRef.current = "";
        router.push("/");
      } catch (error: any) {
        console.error("[Login] Remote signer pairing failed:", error);
        setRemoteBusy(false);
        setRemoteError(error?.message || "Unable to pair with remote signer");
      }
    },
    [remoteSigner, router, setAuthor]
  );

  const handleLogin = useCallback(async () => {
    const cred = inputRef.current?.value?.trim() || "";

    if (/^nsec1/i.test(cred)) {
      if (inputRef.current) inputRef.current.value = "";
      throw new Error(
        "Never paste an nsec private key into a website. Use a NIP-07 browser extension (Alby, nos2x, Flamingo) or Pair Remote Signer (NIP-46 / Amber) instead."
      );
    }

    if (isRemoteSignerUri(cred)) {
      setRemoteModalOpen(true);
      setRemoteToken(cred);
      setRemoteError(null);
      await runRemoteConnect(cred);
      return;
    }

    let loginType = checkType(cred);
    let npub = "";

    // Checking for nip07 extension
    loginType = window.nostr && cred === "" ? LoginType.nip07 : loginType;

    // Else use common credentials
    switch (loginType) {
      case LoginType.npub:
        npub = cred;
        break;
      case LoginType.hex:
        npub = nip19.npubEncode(cred);
        break;
      case LoginType.nip07: {
        const hex = await window.nostr.getPublicKey();
        npub = nip19.npubEncode(hex);
        break;
      }
      case LoginType.nip05: {
        const profile = await nip05.queryProfile(cred);
        if (!profile?.pubkey) {
          throw new Error("NIP-05 profile did not return a public key.");
        }
        npub = nip19.npubEncode(profile.pubkey);
        break;
      }
      default:
        break;
    }

    if (!npub) {
      if (!cred) {
        throw new Error(
          "Enter npub, hex pubkey, or NIP-05 — or use Pair Remote Signer for bunker:// tokens."
        );
      }
      throw new Error(
        "Unrecognized login. For bunker:// or nostrconnect:// tokens, use Pair Remote Signer above."
      );
    }

    setAuthor && setAuthor(npub);
    router.push("/");
  }, [setAuthor, router, runRemoteConnect]);

  const remoteSession = remoteSigner?.getSession();

  const createNostrConnectToken = useCallback(() => {
    if (typeof window === "undefined" || !window.crypto?.getRandomValues) {
      throw new Error("Unable to generate token in this browser");
    }
    const clientSecretKey = generatePrivateKey();
    const relays = getNip46PairingRelays(getAllRelays(defaultRelays));
    const tempClientPubkey = getPublicKey(clientSecretKey);
    const challengeBytes = new Uint8Array(8);
    window.crypto.getRandomValues(challengeBytes);
    const challengeSecret = Array.from(challengeBytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    rememberNostrConnectClientKey(tempClientPubkey, clientSecretKey);
    const query = new URLSearchParams();
    relays.forEach((relay) => query.append("relay", relay));
    query.set("secret", challengeSecret);
    query.set("name", "gittr.space");
    query.set("perms", DEFAULT_REMOTE_PERMISSIONS.join(","));
    return `nostrconnect://${tempClientPubkey}?${query.toString()}`;
  }, [defaultRelays]);

  const handleRemoteConnect = useCallback(() => {
    const token = remoteToken.trim();
    if (!token) {
      setRemoteError("Paste a bunker:// or nostrconnect:// token.");
      return;
    }
    return runRemoteConnect(token);
  }, [runRemoteConnect, remoteToken]);

  const handleRemoteDisconnect = useCallback(() => {
    remoteSigner?.disconnect();
    setRemoteToken("");
    setGeneratedNostrConnect("");
    latestNostrConnectRef.current = "";
    setRemoteError(null);
  }, [remoteSigner]);

  // QR Scanner functions
  const stopQRScanner = useCallback(async () => {
    if (qrScannerRef.current) {
      try {
        await qrScannerRef.current.stop();
      } catch (err: any) {
        console.warn("[Login] Error stopping QR scanner:", err);
      }
      qrScannerRef.current.clear();
      qrScannerRef.current = null;
    }
    setShowQRScanner(false);
  }, []);

  const startQRScanner = useCallback(async () => {
    // Wait for the DOM element to be available
    setShowQRScanner(true);

    // Use setTimeout to ensure DOM is updated
    setTimeout(async () => {
      const container = document.getElementById("qr-scanner-container");
      if (!container) {
        console.error("[Login] QR scanner container not found");
        setRemoteError("QR scanner container not found. Please try again.");
        setShowQRScanner(false);
        return;
      }

      try {
        // Mobile Chrome is more reliable when permission is explicitly requested first.
        await requestCameraAccess();

        // Stop any existing scanner first
        if (qrScannerRef.current) {
          await qrScannerRef.current.stop().catch(() => {});
          qrScannerRef.current.clear();
        }

        const scanner = new Html5Qrcode("qr-scanner-container");
        qrScannerRef.current = scanner;

        const cameras = await Html5Qrcode.getCameras().catch(() => []);
        const preferredCamera =
          cameras.find((camera) =>
            /back|rear|environment/i.test(camera.label || "")
          ) || cameras[0];
        const cameraSource = preferredCamera?.id
          ? preferredCamera.id
          : { facingMode: "environment" };

        await scanner.start(
          cameraSource,
          {
            fps: 10,
            qrbox: { width: 250, height: 250 },
            aspectRatio: 1.0,
          },
          (decodedText) => {
            // Successfully scanned a QR code
            console.log("[Login] QR code scanned:", decodedText);
            stopQRScanner().catch(console.error);

            // Validate it's a bunker:// or nostrconnect:// URI
            if (
              decodedText.startsWith("bunker://") ||
              decodedText.startsWith("nostrconnect://")
            ) {
              setRemoteToken(decodedText);
              setRemoteError(null);
            } else {
              setRemoteError(
                "Scanned QR code is not a valid bunker:// or nostrconnect:// token"
              );
            }
          },
          (errorMessage) => {
            // Scanning failed or no QR code found - ignore, keep scanning
            // Only log if it's not the expected "No QR code found" message
            if (
              !errorMessage.includes("No QR code found") &&
              !errorMessage.includes("NotFoundException")
            ) {
              console.debug("[Login] QR scan:", errorMessage);
            }
          }
        );
      } catch (error: any) {
        console.error("[Login] Failed to start QR scanner:", error);
        const msg = String(error?.message || error || "");
        const denied =
          /NotAllowedError|Permission denied|Permission dismissed|permission/i.test(
            msg
          );
        const insecure =
          /secure context|Only secure origins|https/i.test(msg) &&
          typeof window !== "undefined" &&
          window.location.protocol !== "https:";
        setRemoteError(
          denied
            ? "Camera access denied. In Chrome: tap the lock icon in the address bar, allow Camera, then try Scan QR again."
            : insecure
            ? "Camera access requires HTTPS. Open gittr over https:// and try again."
            : `Camera access failed: ${
                error.message || "Please allow camera permissions"
              }`
        );
        setShowQRScanner(false);
        if (qrScannerRef.current) {
          qrScannerRef.current.clear();
        }
      }
    }, 100); // Small delay to ensure DOM is ready
  }, [requestCameraAccess, stopQRScanner]);

  // Cleanup scanner on unmount or modal close
  useEffect(() => {
    if (!remoteModalOpen) {
      stopQRScanner().catch(console.error);
    }
    return () => {
      stopQRScanner().catch(console.error);
    };
  }, [remoteModalOpen, stopQRScanner]);

  // Auto-login with NIP-07 extension if available
  useEffect(() => {
    // Only attempt auto-login once
    if (autoLoginAttempted) return;

    const attemptAutoLogin = async () => {
      // Check if NIP-07 extension is available
      if (typeof window !== "undefined" && window.nostr) {
        try {
          setAutoLoginAttempted(true);
          // Try to get public key to verify extension is ready
          await window.nostr.getPublicKey();
          // Extension is ready, auto-login
          await handleLogin();
        } catch (error) {
          // Extension not ready or user denied, don't auto-login
          console.log(
            "[Login] NIP-07 extension detected but not ready for auto-login:",
            error
          );
          setAutoLoginAttempted(false); // Allow retry
        }
      }
    };

    // Try immediately
    attemptAutoLogin();

    // Also try after a delay (extensions may inject window.nostr asynchronously)
    const timer1 = setTimeout(attemptAutoLogin, 500);
    const timer2 = setTimeout(attemptAutoLogin, 1500);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [autoLoginAttempted, handleLogin]);

  return (
    <>
      <div className="flex min-h-full flex-col justify-center py-12 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-md">
          <Image
            width={500}
            height={500}
            className="mx-auto h-12 w-auto"
            src="/logo.svg"
            alt="NostrGit"
          />
          <h1 className="mt-6 text-center text-3xl font-bold tracking-tight">
            Sign in
          </h1>
        </div>

        <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
          <div className="bg-[#171B21] py-8 px-4 shadow sm:rounded-lg sm:px-10">
            {/* Remote Signer Option - Prominent */}
            <div className="space-y-2 mb-6">
              <Button
                variant="outline"
                type="button"
                className="flex w-full items-center justify-center gap-2 border-purple-700/50 hover:border-purple-600"
                onClick={() => {
                  setRemoteModalOpen(true);
                  setRemoteError(null);
                }}
              >
                <Shield className="h-4 w-4" />
                {remoteSession
                  ? "Reconnect Remote Signer"
                  : "Pair Remote Signer (NIP-46)"}
              </Button>
              <p className="text-xs text-gray-400 text-center">
                Paste or scan a{" "}
                <code className="font-mono text-purple-400">bunker://</code> or{" "}
                <code className="font-mono text-purple-400">
                  nostrconnect://
                </code>{" "}
                token from your hardware signer.
              </p>
              {remoteSession ? (
                <div className="rounded border border-purple-700/40 bg-purple-950/30 px-3 py-2 text-xs text-purple-100">
                  <p className="font-semibold text-purple-300">
                    Remote signer paired
                  </p>
                  <p className="mt-1 break-all text-[11px] text-purple-200/80">
                    {remoteSession.userPubkey}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="mt-2 h-7 text-xs text-purple-300 hover:text-white"
                    onClick={handleRemoteDisconnect}
                  >
                    Disconnect remote signer
                  </Button>
                </div>
              ) : null}
            </div>

            {/* Divider */}
            <div className="relative mb-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-lightgray" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="bg-[#171B21] px-2 text-gray-500">OR</span>
              </div>
            </div>

            {/* Traditional Login Form */}
            <form className="space-y-6" onSubmit={handleSubmit}>
              <div>
                <div className="flex justify-between">
                  <label
                    htmlFor="key"
                    className="block text-sm font-medium leading-6"
                  >
                    npub, hex pubkey, or NIP-05 name
                  </label>
                  <label
                    htmlFor="key"
                    className="text-sm font-medium leading-6"
                  >
                    <a
                      href="https://nostr.how/get-started"
                      className="font-bold font-medium text-purple-500"
                    >
                      What are these?
                    </a>
                  </label>
                </div>
                <div className="mt-2">
                  <Input
                    id="key"
                    name="key"
                    type="text"
                    required
                    className="w-fulls block"
                    ref={inputRef}
                  />
                </div>
              </div>

              <div>
                <Button
                  variant={"success"}
                  type="submit"
                  className="flex w-full justify-center"
                >
                  Sign in
                </Button>
              </div>
              {loginError ? (
                <p className="text-sm text-red-400">{loginError}</p>
              ) : null}
            </form>
            {mounted && hasNip07 ? (
              <div className="mt-6">
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-lightgray" />
                  </div>
                  <div className="relative flex justify-center text-sm">
                    <span className="bg-[#171B21] px-2 text-gray-500">OR</span>
                  </div>
                </div>
                <div className="mt-6">
                  <Button
                    variant="outline"
                    className="flex justify-center gap-2 items-center w-full"
                    onClick={handleLogin}
                  >
                    <Puzzle />
                    <p className="text-center">Continue with extension</p>
                  </Button>
                  <p className="mt-2 text-xs text-gray-400 text-center">
                    ✓ NIP-07 extension detected. You will be signed in
                    automatically, or click above to sign in manually.
                  </p>
                </div>
              </div>
            ) : mounted ? (
              <div className="mt-6">
                <div className="relative">
                  <div className="relative flex justify-center text-sm">
                    <span className="px-2">Or</span>
                  </div>
                </div>
                <div className="mt-6">
                  <div className="relative">
                    <div className="relative flex justify-center text-center text-sm">
                      <span className="px-2 text-gray-400">
                        <span className="mr-1">
                          For better security, download a NIP-07 extension like
                        </span>
                        <a
                          className="underline text-purple-400 hover:text-purple-300"
                          href="https://www.getflamingo.org"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Flamingo
                        </a>
                        <span className="ml-1 mr-1">or</span>
                        <a
                          className="underline text-purple-400 hover:text-purple-300"
                          href="https://addons.mozilla.org/en-US/firefox/addon/nos2x-fox/"
                          target="_blank"
                          rel="noreferrer"
                        >
                          nos2x-fox
                        </a>
                        .
                        <span className="block mt-2 text-gray-400 text-xs">
                          On mobile browsers without extensions, install{" "}
                          <a
                            className="underline"
                            href="https://github.com/haorendashu/nowser"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Nowser
                          </a>{" "}
                          to sign via NIP-46/NIP-07.
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              // Server-side render: show placeholder to match client initial render
              <div className="mt-6">
                <div className="relative">
                  <div className="relative flex justify-center text-sm">
                    <span className="px-2">Or</span>
                  </div>
                </div>
                <div className="mt-6">
                  <div className="relative">
                    <div className="relative flex justify-center text-center text-sm">
                      <span className="px-2">
                        <span className="mr-1">
                          For better security, download a NIP-07 extension like
                        </span>
                        <a
                          className="underline"
                          href="https://www.getflamingo.org"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Flamingo
                        </a>
                        <span className="ml-1 mr-1">or</span>
                        <a
                          className="underline"
                          href="https://addons.mozilla.org/en-US/firefox/addon/nos2x-fox/"
                          target="_blank"
                          rel="noreferrer"
                        >
                          nos2x-fox
                        </a>
                        .
                        <span className="block mt-2 text-gray-400 text-xs">
                          On mobile browsers without extensions, install{" "}
                          <a
                            className="underline"
                            href="https://github.com/haorendashu/nowser"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Nowser
                          </a>{" "}
                          to sign via NIP-46/NIP-07.
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="flex justify-center center mt-1">
            <p>
              Don&apos;t have a
              <a href="https://nostr.how/">
                <b className="font-medium text-purple-500 ml-1 mr-1">Nostr</b>
              </a>
              profile?
            </p>
            <a href="/signup" className="font-medium text-purple-500 ml-1">
              Create one here.
            </a>
          </div>
        </div>
      </div>
      {remoteModalOpen ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 px-4">
          <div className="w-full max-w-lg rounded-xl border border-purple-800/40 bg-[#0f1117] p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-xl font-semibold">
                  Pair Remote Signer (NIP-46)
                </h2>
                <p className="mt-1 text-sm text-gray-400">
                  Scan or paste the{" "}
                  <code className="font-mono text-purple-400">bunker://</code>{" "}
                  QR/text shown on your remote signer device.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRemoteModalOpen(false)}
                className="rounded-full p-1 text-gray-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="remote-token"
                  className="text-sm font-medium flex-1"
                >
                  Remote signer token
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={remoteBusy}
                  onClick={() => {
                    try {
                      const token = createNostrConnectToken();
                      latestNostrConnectRef.current = token;
                      setGeneratedNostrConnect(token);
                      setRemoteToken(token);
                      setShowPairingQR(true);
                      setShowQRScanner(false);
                      setRemoteError(null);
                      // Start NIP-46 immediately so relays are subscribed before Amber sends.
                      void runRemoteConnect(token);
                    } catch (error: any) {
                      setRemoteError(
                        error?.message ||
                          "Unable to generate nostrconnect token"
                      );
                    }
                  }}
                  className="flex items-center gap-1.5"
                >
                  <Scan className="h-3.5 w-3.5" />
                  Show QR
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    if (showQRScanner) {
                      await stopQRScanner();
                      setShowQRScanner(false);
                    } else {
                      setShowPairingQR(false);
                      await startQRScanner();
                    }
                  }}
                  className="flex items-center gap-1.5"
                >
                  {showQRScanner ? (
                    <>
                      <X className="h-3.5 w-3.5" />
                      Stop Camera
                    </>
                  ) : (
                    <>
                      <Camera className="h-3.5 w-3.5" />
                      Scan QR
                    </>
                  )}
                </Button>
              </div>
              {showPairingQR ? (
                <div className="space-y-3 rounded-lg border border-purple-800/40 bg-purple-950/20 p-3">
                  <p className="text-xs text-purple-200">
                    Gittr is already listening — scan this QR with Amber or
                    Primal and approve. Primal watches its own bunker relay;
                    that relay is in this QR. In Amber, choose{" "}
                    <span className="font-semibold">Create new</span> if it
                    asks. You can tap{" "}
                    <span className="font-semibold">Pair &amp; Login</span>{" "}
                    again only if pairing got stuck.
                  </p>
                  <div className="mx-auto inline-flex rounded-lg bg-white p-3">
                    <QRCodeSVG
                      value={generatedNostrConnect || remoteToken}
                      size={220}
                      includeMargin={true}
                      bgColor="#ffffff"
                      fgColor="#000000"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      type="button"
                      className="flex-1"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            generatedNostrConnect || remoteToken
                          );
                        } catch (err) {
                          console.warn("[Login] Failed to copy token", err);
                        }
                      }}
                    >
                      Copy Token
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="flex-1"
                      onClick={() => setShowPairingQR(false)}
                    >
                      Hide QR
                    </Button>
                  </div>
                </div>
              ) : showQRScanner ? (
                <div
                  ref={qrScanAreaRef}
                  id="qr-scanner-container"
                  className="w-full rounded-lg border border-purple-800/40 bg-black/50 overflow-hidden"
                  style={{ minHeight: "250px" }}
                />
              ) : (
                <textarea
                  id="remote-token"
                  name="remote-token"
                  placeholder="bunker://<pubkey>?relay=wss://...&secret=..."
                  value={remoteToken}
                  onChange={(e) => {
                    const v = normalizePastedRemoteToken(e.target.value);
                    setRemoteToken(v);
                    setRemoteError(null);
                    if (v.startsWith("bunker://")) {
                      setGeneratedNostrConnect("");
                      setShowPairingQR(false);
                      latestNostrConnectRef.current = "";
                    }
                  }}
                  rows={4}
                  className="font-mono text-xs w-full rounded-md border border-zinc-700 bg-black/40 px-3 py-2 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
                  spellCheck={false}
                />
              )}
              {remoteError ? (
                <p className="text-sm text-red-400">{remoteError}</p>
              ) : null}
              <p className="text-xs text-gray-400">
                Learn more about this flow in{" "}
                <a
                  href="https://nips.nostr.com/46"
                  className="text-purple-400 underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  NIP-46 (Remote Signing)
                </a>
                . Amber freezes a connected app&apos;s relay list when you first
                pair — if you add{" "}
                <code className="font-mono text-purple-300">
                  wss://relay.gittr.space
                </code>{" "}
                in Amber later or see{" "}
                <code className="font-mono text-purple-300">
                  ephemeral event expired
                </code>
                , create a new{" "}
                <code className="font-mono text-purple-300">bunker://</code>{" "}
                token in Amber and paste it here.
              </p>
            </div>
            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <Button
                type="button"
                className="flex-1"
                onClick={handleRemoteConnect}
                disabled={remoteBusy || !remoteSigner}
              >
                {remoteBusy
                  ? "Pairing..."
                  : !remoteSigner
                  ? "Preparing signer..."
                  : "Pair & Login"}
              </Button>
              <Button
                variant="ghost"
                className="flex-1"
                onClick={() => {
                  setRemoteModalOpen(false);
                  setRemoteError(null);
                  setRemoteBusy(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
