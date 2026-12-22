import { defineEventHandler, getRequestURL } from "h3";
import { honoApp } from "../utils/hono";

export default defineEventHandler((event) => {
  const url = getRequestURL(event);
  return honoApp.fetch(new Request(new URL("/ready", url.origin).toString()));
});
