import React from "react";
import { View } from "react-native";
import Button from "../components/Button";
import SavedStudyScreen from "./SavedStudyScreen";
export default function FlashcardsScreen(props) {
  return (
    <View style={{ flex: 1 }}>
      <Button
        title="Offline review"
        onPress={() => props.navigation.navigate("OfflineReview")}
      />
      <SavedStudyScreen {...props} kind="flashcards" />
    </View>
  );
}
