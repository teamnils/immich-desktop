// Immich starts zip downloads with a hidden <form method=post target=_blank>.
// The app has no second window, so submit it in the current one: the response is
// an attachment, which downloads without leaving the page.
(() => {
  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () {
    if (
      this.target === '_blank' &&
      this.method === 'post' &&
      new URL(this.action, location.href).origin === location.origin
    ) {
      this.target = '_self';
    }
    return submit.call(this);
  };
})();
