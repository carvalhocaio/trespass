export default defineNuxtRouteMiddleware(async () => {
  try {
    const { session } = await useAuthSession();

    if (!session.value) {
      return navigateTo("/login");
    }
  } catch {
    return navigateTo("/login");
  }
});
