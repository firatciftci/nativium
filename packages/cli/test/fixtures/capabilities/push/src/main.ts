void navigator.serviceWorker.ready.then(async (registration) => {
  const subscription = await registration.pushManager.getSubscription();
  document.title = subscription?.endpoint ?? "";
});
