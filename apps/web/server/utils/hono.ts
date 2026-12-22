import { createApp } from "server";

export const honoApp = createApp({
  recoverScans: process.env.NODE_ENV !== "test",
});
