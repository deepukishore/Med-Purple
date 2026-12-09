import { openDatabaseAsync } from "expo-sqlite";
import { api } from "./context/AppContext";
import { createReviewStorage } from "./reviewStorage";
export const { readPack, downloadPack, ratePack, syncPack } =
  createReviewStorage(openDatabaseAsync, api);
