#include "catalog.h"
#include <ctype.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void copy(char *d, size_t cap, const char *s) {
  size_t n = strlen(s);
  if (n >= cap)
    n = cap - 1;
  memcpy(d, s, n);
  d[n] = 0;
}
int valid_ipv4(const char *s) {
  unsigned a, b, c, d;
  char tail, canonical[16];
  if (!s || sscanf(s, "%u.%u.%u.%u%c", &a, &b, &c, &d, &tail) != 4 || a > 255 ||
      b > 255 || c > 255 || d > 255)
    return 0;
  snprintf(canonical, sizeof(canonical), "%u.%u.%u.%u", a, b, c, d);
  return !strcmp(s, canonical);
}
static int ascii_alnum(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
         (c >= '0' && c <= '9');
}
int valid_sstp_host(const char *s) {
  if (!s || !*s || strlen(s) > 127 || valid_ipv4(s))
    return 0;
  size_t label = 0;
  int dots = 0, letters = 0;
  char previous = 0;
  for (const char *p = s; *p; p++) {
    if (*p == '.') {
      if (!label || label > 63 || previous == '-')
        return 0;
      dots++;
      label = 0;
    } else {
      if (!ascii_alnum(*p) && *p != '-')
        return 0;
      if (!label && *p == '-')
        return 0;
      if ((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z'))
        letters = 1;
      label++;
    }
    previous = *p;
  }
  return dots && letters && label && label <= 63 && previous != '-';
}
int catalog_sstp_host(const char *alias, char *out, size_t cap) {
  if (!alias || !*alias || strlen(alias) > 100 || !cap)
    return 0;
  char value[128];
  int n = snprintf(value, sizeof(value),
                   strchr(alias, '.') ? "%s" : "%s.opengw.net", alias);
  if (n < 0 || (size_t)n >= sizeof(value))
    return 0;
  for (char *p = value; *p; p++)
    if (*p >= 'A' && *p <= 'Z')
      *p = (char)(*p - 'A' + 'a');
  const char suffix[] = ".opengw.net";
  size_t len = strlen(value), sl = sizeof(suffix) - 1;
  if (!valid_sstp_host(value) || len <= sl ||
      strcmp(value + len - sl, suffix) || len >= cap)
    return 0;
  memcpy(out, value, len + 1);
  return 1;
}
void catalog_free(Catalog *c) { memset(c, 0, sizeof(*c)); }
/* Decode CSV in place. A quoted final field must close, including at EOL. */
static int columns(char *s, char **f, int cap) {
  char *r = s, *w = s;
  int n = 0;
  for (;;) {
    if (n == cap)
      return -1;
    f[n++] = w;
    if (*r == '"') {
      int closed = 0;
      r++;
      while (*r) {
        if (*r == '"') {
          r++;
          if (*r == '"') {
            *w++ = *r++;
            continue;
          }
          closed = 1;
          break;
        }
        *w++ = *r++;
      }
      if (!closed || (*r && *r != ','))
        return -1;
    } else
      while (*r && *r != ',') {
        if (*r == '"')
          return -1;
        *w++ = *r++;
      }
    int more = (*r == ',');
    if (more)
      r++;
    *w++ = 0;
    if (!more)
      return n;
  }
}
static unsigned long number(const char *s) {
  uint64_t n = 0;
  if (!*s)
    return 0;
  for (; *s; s++) {
    if (*s < '0' || *s > '9')
      return 0;
    n = n * 10 + (unsigned)(*s - '0');
    if (n > UINT32_MAX)
      return UINT32_MAX;
  }
  return (unsigned long)n;
}
static int text_ok(const char *s, size_t cap) {
  if (!*s || strlen(s) >= cap)
    return 0;
  for (; *s; s++)
    if ((unsigned char)*s < 32 || *s == 127)
      return 0;
  return 1;
}
int catalog_parse(Catalog *c, const char *data, size_t len) {
  if (!data || !len || len > MAX_FEED || memchr(data, 0, len))
    return 0;
  char *buf = malloc(len + 1);
  Catalog *tmp = calloc(1, sizeof(*tmp));
  if (!buf || !tmp) {
    free(buf);
    free(tmp);
    return 0;
  }
  memcpy(buf, data, len);
  buf[len] = 0;
  char *line = buf;
  while (line && tmp->count < MAX_SERVERS) {
    char *next = strchr(line, '\n');
    if (next)
      *next++ = 0;
    size_t n = strlen(line);
    if (n && line[n - 1] == '\r')
      line[n - 1] = 0;
    if (*line && *line != '#' && *line != '*') {
      char *f[15], host[128];
      int nf = columns(line, f, 15);
      if (nf == 15 && valid_ipv4(f[1]) &&
          catalog_sstp_host(f[0], host, sizeof(host)) && text_ok(f[5], 96) &&
          strlen(f[6]) == 2 && ascii_alnum(f[6][0]) && ascii_alnum(f[6][1]) &&
          isalpha((unsigned char)f[6][0]) && isalpha((unsigned char)f[6][1])) {
        int duplicate = 0;
        for (size_t i = 0; i < tmp->count; i++)
          if (!strcmp(tmp->servers[i].host, host))
            duplicate = 1;
        if (!duplicate) {
          Server *s = &tmp->servers[tmp->count++];
          copy(s->host, sizeof(s->host), host);
          copy(s->ip, sizeof(s->ip), f[1]);
          copy(s->country, sizeof(s->country), f[5]);
          copy(s->code, sizeof(s->code), f[6]);
          s->score = number(f[2]);
          s->ping = number(f[3]);
          s->speed = number(f[4]);
          s->sessions = number(f[7]);
          /* The protocol-specific last column is deliberately never decoded. */
        }
      }
    }
    line = next;
  }
  free(buf);
  if (!tmp->count) {
    free(tmp);
    return 0;
  }
  *c = *tmp;
  free(tmp);
  return 1;
}
