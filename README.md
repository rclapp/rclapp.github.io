# rclapp.github.io

Ryan Clapp's blog: <https://rclapp.github.io>. A Jekyll site with the minima theme, built by GitHub Pages on every push to `main`. It takes a minute or two to appear.

## Add a post

Create `_posts/YYYY-MM-DD-short-title.md` with front matter:

```yaml
---
title: "Post title"
description: "One sentence. Shown under the title on the home page and in link previews."
image: /assets/img/some-screenshot.png   # optional, for link previews: 1200×630
---
```

Wrap Home Assistant templates in `{% raw %}` … `{% endraw %}`, otherwise Jekyll tries to render the `{{ }}` and `{% %}` itself.

A post dated in the future isn't published until that day's next build. A post with `redirect_to:` sends readers to a project's own site.

## Theme changes

- `_layouts/home.html`: the home page, with each post's description.
- `_includes/footer.html`: the footer, without the name twice.
