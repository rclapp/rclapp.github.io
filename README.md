# rclapp.github.io

Jekyll site served by GitHub Pages (minima theme). No build tooling needed: GitHub builds it on push.

## Publish

1. Make this repo public (Settings → General → Danger Zone → Change visibility).
2. Settings → Pages → Build and deployment → Source: **Deploy from a branch**, Branch: **main** / **(root)**.
3. The site appears at https://rclapp.github.io a minute or two later.

## Add a post

Create `_posts/YYYY-MM-DD-short-title.md` with front matter:

```yaml
---
title: "Post title"
description: "One sentence, used for the Facebook / link preview."
image: /assets/img/some-screenshot.png   # optional preview image
---
```

Wrap any Home Assistant templates in `{% raw %}` … `{% endraw %}`, otherwise Jekyll
tries to render the `{{ }}` and `{% %}` itself.

## Preview image

Facebook and other sites show `image:` from the front matter in the link card.
Put a 1200×630 screenshot in `assets/img/` and set `image:` on the post.
