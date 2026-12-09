import React, { useEffect, useRef, useState } from "react";
import { AppState, Image, ScrollView, Text, View } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import * as SecureStore from "expo-secure-store";
import Button from "../components/Button";
import { useApp } from "../context/AppContext";
import { readPack, downloadPack, ratePack, syncPack } from "../offlineStore";
import { colors, fonts } from "../theme";

export const ownerKey = "mp_offline_owner";
export function OfflineSync({ owner }) {
  useEffect(() => {
    if (!owner) return;
    let active = true;
    const sync = () => {
      if (active) syncPack(owner).catch(() => {});
    };
    const unsubscribe = NetInfo.addEventListener((n) => {
      if (n.isConnected && n.isInternetReachable !== false) sync();
    });
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") sync();
    });
    sync();
    return () => {
      active = false;
      unsubscribe();
      sub.remove();
    };
  }, [owner]);
  return null;
}
function Diagram({ card, images, shown }) {
  const [ratio, setRatio] = useState(1);
  return (
    <View style={{ width: "100%", aspectRatio: ratio }}>
      <Image
        source={{ uri: images[card.visual.diagram] }}
        resizeMode="stretch"
        onLoad={(e) => {
          const { width, height } = e.nativeEvent.source;
          if (width && height) setRatio(width / height);
        }}
        style={{ width: "100%", height: "100%" }}
      />
      {card.visual.masks
        .filter((m) => !(shown && m.id === card.visual.target))
        .map((m) => (
          <View
            key={m.id}
            style={{
              position: "absolute",
              left: m.x * 100 + "%",
              top: m.y * 100 + "%",
              width: m.w * 100 + "%",
              height: m.h * 100 + "%",
              backgroundColor: "#443344",
              borderWidth: m.id === card.visual.target ? 3 : 0,
              borderColor: "#edaf63",
            }}
          />
        ))}
    </View>
  );
}
export default function OfflineReview({ reconnect }) {
  const { user } = useApp(),
    [owner, setOwner] = useState(null),
    [pack, setPack] = useState(null),
    [busy, working] = useState(false),
    [error, fail] = useState(""),
    [shown, reveal] = useState(false),
    [loaded, ready] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    (async () => {
      const id =
        user?.id ||
        ((await SecureStore.getItemAsync("mp_refresh"))
          ? await SecureStore.getItemAsync(ownerKey)
          : null);
      const saved = id ? await readPack(id) : null;
      if (active) {
        setOwner(id);
        setPack(saved);
        ready(true);
      }
    })().catch((e) => {
      if (active) {
        fail(e.message);
        ready(true);
      }
    });
    return () => {
      active = false;
    };
  }, [user?.id]);
  useEffect(() => {
    if (!owner) return;
    let active = true;
    let disconnected = false;
    async function connected(state) {
      if (!state.isConnected || state.isInternetReachable === false) {
        disconnected = true;
        return;
      }
      if (!user) {
        if (disconnected) {
          disconnected = false;
          reconnect?.();
        }
        return;
      }
      try {
        const next = await syncPack(owner);
        if (active && next && !lock.current) setPack(next);
      } catch (e) {
        if (active) fail(e.message);
      }
    }
    const unsub = NetInfo.addEventListener(connected);
    return () => {
      active = false;
      unsub();
    };
  }, [owner, user?.id, reconnect]);
  async function act(fn) {
    if (lock.current) return;
    lock.current = true;
    working(true);
    fail("");
    try {
      setPack(await fn());
      reveal(false);
    } catch (e) {
      fail(e.message);
    } finally {
      lock.current = false;
      working(false);
    }
  }
  async function rate(rating) {
    const saved = await ratePack(pack, rating);
    if (!user || saved.ratings.length !== saved.items.length) return saved;
    const net = await NetInfo.fetch();
    if (!net.isConnected || net.isInternetReachable === false) return saved;
    try {
      return await syncPack(owner);
    } catch (e) {
      fail(e.message);
      return saved;
    }
  }
  const card = pack?.items[pack.ratings.length];
  return (
    <ScrollView
      contentContainerStyle={{
        padding: 22,
        gap: 14,
        backgroundColor: "#faf5ea",
        flexGrow: 1,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ fontFamily: fonts.bold, fontSize: 28, color: colors.ink }}
      >
        Offline review
      </Text>
      {error && <Text accessibilityRole="alert">{error}</Text>}
      {!loaded ? (
        <Text>Opening downloaded session…</Text>
      ) : !pack ? (
        <>
          <Text>
            {user
              ? "Download your next review cards and their diagrams."
              : "No review session downloaded for this device."}
          </Text>
          {owner && user && (
            <Button
              title={busy ? "Downloading…" : "Download review session"}
              disabled={busy}
              onPress={() => act(() => downloadPack(owner))}
            />
          )}
        </>
      ) : card ? (
        <>
          <Text>
            Downloaded · Card {pack.ratings.length + 1} of {pack.items.length} ·{" "}
            {card.label}
          </Text>
          <Text style={{ fontSize: 21 }}>{card.question}</Text>
          {card.visual && (
            <Diagram card={card} images={pack.images} shown={shown} />
          )}
          {shown ? (
            <>
              <Text>{card.answer}</Text>
              <Button
                title="Needs another look"
                disabled={busy}
                onPress={() => act(() => rate("again"))}
              />
              <Button
                title="Recalled it"
                disabled={busy}
                onPress={() => act(() => rate("good"))}
              />
            </>
          ) : (
            <Button title="Reveal answer" onPress={() => reveal(true)} />
          )}
        </>
      ) : (
        <>
          <Text>
            {pack.ratings.length} cards completed ·{" "}
            {pack.synced ? "Synced" : "Saved on device, awaiting sync"}
          </Text>
          {user && (
            <Button
              disabled={busy}
              title={pack.synced ? "Download next session" : "Sync now"}
              onPress={() =>
                act(() => (pack.synced ? downloadPack(owner) : syncPack(owner)))
              }
            />
          )}
        </>
      )}
      {reconnect && (
        <Button
          variant="secondary"
          title="Reconnect to Med Purple"
          onPress={reconnect}
        />
      )}
    </ScrollView>
  );
}
