import React, { useRef, useState } from "react";
import { Text, View, Linking } from "react-native";
import Screen from "../components/Screen";
import Button from "../components/Button";
import { ErrorState, Skeleton } from "../components/States";
import useData from "../hooks/useData";
import { api } from "../context/AppContext";
import { styles as s, colors } from "../theme";
import { requestId } from "../requestId";

function Outcome({ entry }) {
  return (
    <Text style={s.small}>
      {entry.correct ? "Correct" : "Missed"} · {entry.selected} ·{" "}
      {entry.confidence || "Confidence unrecorded"} ·{" "}
      {new Date(entry.date).toLocaleString()}
    </Text>
  );
}
export function RetryMistakes({ navigation }) {
  const d = useData("/notebook");
  const n = d.data?.eligible.length;
  return n ? (
    <Button
      title={`Retry ${n} mistake${n === 1 ? "" : "s"}`}
      onPress={() => navigation.push("Notebook", { retry: true })}
    />
  ) : null;
}
export default function NotebookScreen({ navigation, route }) {
  const data = useData("/notebook"),
    [queue, setQueue] = useState(null),
    [selected, choose] = useState(null),
    [result, setResult] = useState(null),
    [confidence, rate] = useState(null);
  const [busy, working] = useState(false),
    [error, fail] = useState("");
  const key = useRef(requestId());
  const ids = queue ?? (route.params?.retry ? data.data?.eligible : []);
  const item = data.data?.entries.find((e) => e.id === ids?.[0]);
  async function save(fn) {
    if (busy) return;
    working(true);
    fail("");
    try {
      await fn();
      data.reload();
    } catch (e) {
      fail(e.message);
    } finally {
      working(false);
    }
  }
  function start(ids) {
    setQueue(ids);
    choose(null);
    setResult(null);
    rate(null);
    key.current = requestId();
  }
  if (!data.data)
    return data.error ? (
      <ErrorState message={data.error} onRetry={data.reload} />
    ) : (
      <Skeleton />
    );
  return (
    <Screen>
      <Text style={s.title}>Mistake notebook</Text>
      {error && <Text accessibilityRole="alert">{error}</Text>}
      {item ? (
        <View style={s.card}>
          <Text style={s.small}>
            {item.variant && !item.retries.length
              ? "New question on this concept"
              : "Repeat question"}
          </Text>
          <Text style={s.heading}>{item.variant || item.stem}</Text>
          {item.options.map((v, i) => (
            <Button
              key={v}
              title={v}
              disabled={busy || !!result}
              variant={selected === i ? "primary" : "secondary"}
              onPress={() => choose(i)}
            />
          ))}
          {result ? (
            <>
              <Text>
                {result.correct ? "Correct" : "Missed"} · {item.answer}
              </Text>
              <Text>{result.explanation}</Text>
              <Button
                title={ids.length > 1 ? "Next mistake" : "Return to notebook"}
                onPress={() => start(ids.slice(1))}
              />
            </>
          ) : (
            <>
              <Text>How confident are you?</Text>
              <View style={s.row}>
                {["sure", "guessed"].map((v) => (
                  <Button
                    key={v}
                    title={v === "sure" ? "Sure" : "Guessed"}
                    variant={confidence === v ? "primary" : "secondary"}
                    onPress={() => rate(v)}
                  />
                ))}
              </View>
              <Button
                disabled={selected === null || busy}
                title="Check retry"
                onPress={() =>
                  save(async () => {
                    setQueue([...ids]);
                    setResult(
                      await api.post("/mcqs/" + item.question_id + "/answer", {
                        retry_of: item.id,
                        request_id: key.current,
                        selected_index: selected,
                        confidence,
                      }),
                    );
                  })
                }
              />
            </>
          )}
        </View>
      ) : (
        <>
          {data.data.eligible.length > 0 && (
            <Button
              title={`Retry ${data.data.eligible.length} mistake${data.data.eligible.length === 1 ? "" : "s"}`}
              onPress={() => start(data.data.eligible)}
            />
          )}
          {!data.data.entries.length && (
            <>
              <Text>
                Your missed questions will appear here after you answer a quiz.
              </Text>
              <Button
                title="Start your first quiz"
                onPress={() => navigation.navigate("MCQs")}
              />
            </>
          )}
          {data.data.entries.map((e) => (
            <View key={e.id} style={s.card}>
              <Text style={s.small}>{e.topic}</Text>
              <Text style={s.heading}>{e.stem}</Text>
              <Outcome entry={e} />
              <Text>
                {e.answer} · {e.explanation}
              </Text>
              <Button
                title="Read the source"
                variant="secondary"
                onPress={() => Linking.openURL(e.source)}
              />
              <Text>Why I missed it</Text>
              {[
                "Mixed up two terms",
                "Misread the question",
                "Forgot the concept",
              ].map((reason) => (
                <Button
                  key={reason}
                  disabled={busy}
                  title={reason}
                  variant={e.reason === reason ? "primary" : "secondary"}
                  onPress={() =>
                    save(() =>
                      api.put("/notebook/" + e.id + "/reason", { reason }),
                    )
                  }
                />
              ))}
              {e.retries.map((r, i) => (
                <View
                  key={r.id}
                  style={{
                    borderLeftWidth: 1,
                    borderColor: colors.purple[500],
                    paddingLeft: 12,
                  }}
                >
                  <Text>
                    Retry {i + 1} · {e.variant || e.stem}
                  </Text>
                  <Outcome entry={r} />
                </View>
              ))}
            </View>
          ))}
        </>
      )}
    </Screen>
  );
}
