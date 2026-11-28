#include "catalog.h"
#include <ctype.h>
#include <limits.h>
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
  char tail;
  if (sscanf(s, "%u.%u.%u.%u%c", &a, &b, &c, &d, &tail) != 4)
    return 0;
  if (a > 255 || b > 255 || c > 255 || d > 255)
    return 0;
  char canonical[16];
  snprintf(canonical, sizeof(canonical), "%u.%u.%u.%u", a, b, c, d);
  return !strcmp(s, canonical);
}
static int b64val(unsigned char c) {
  if (c >= 'A' && c <= 'Z')
    return c - 'A';
  if (c >= 'a' && c <= 'z')
    return c - 'a' + 26;
  if (c >= '0' && c <= '9')
    return c - '0' + 52;
  return c == '+' ? 62 : c == '/' ? 63 : -1;
}
static char *decode(const char *s) {
  size_t n = strlen(s), j = 0;
  unsigned acc = 0;
  int bits = 0, padding = 0;
  if (n == 0 || n > MAX_PROFILE * 4 / 3 + 4)
    return NULL;
  char *out = malloc(n / 4 * 3 + 4);
  if (!out)
    return NULL;
  for (size_t i = 0; i < n; i++) {
    unsigned char ch = (unsigned char)s[i];
    if (ch == '=') {
      padding = 1;
      continue;
    }
    if (isspace(ch))
      continue;
    int v = b64val(ch);
    if (v < 0 || padding) {
      free(out);
      return NULL;
    }
    acc = (acc << 6) | (unsigned)v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      unsigned char b = (unsigned char)(acc >> bits);
      if (!b || (b < 32 && b != '\n' && b != '\r' && b != '\t')) {
        free(out);
        return NULL;
      }
      out[j++] = (char)b;
    }
  }
  if (j >= MAX_PROFILE) {
    free(out);
    return NULL;
  }
  out[j] = 0;
  return out;
}
void catalog_free(Catalog *c) {
  for (size_t i = 0; i < c->count; i++)
    free(c->servers[i].profile);
  memset(c, 0, sizeof(*c));
}
static int columns(char *s, char **f, int cap) {
  char *r = s, *w = s;
  int n = 0;
  while (*r && n < cap) {
    f[n++] = w;
    if (*r == '"') {
      r++;
      while (*r) {
        if (*r == '"') {
          r++;
          if (*r == '"') {
            *w++ = *r++;
            continue;
          }
          break;
        }
        *w++ = *r++;
      }
      if (*r && *r != ',')
        return -1;
    } else {
      while (*r && *r != ',')
        *w++ = *r++;
    }
    int more = (*r == ',');
    if (more)
      r++;
    *w++ = 0;
    if (!more)
      break;
  }
  return *r ? -1 : n;
}
static unsigned long number(const char *s) {
  if (!*s || *s == '-')
    return 0;
  char *end;
  unsigned long n = strtoul(s, &end, 10);
  return *end ? 0 : n;
}
int catalog_parse(Catalog *c, const char *data, size_t len) {
  if (!data || !len || len > MAX_FEED || memchr(data, 0, len))
    return 0;
  char *buf = malloc(len + 1);
  if (!buf)
    return 0;
  memcpy(buf, data, len);
  buf[len] = 0;
  Catalog *tmp = calloc(1, sizeof(*tmp));
  if (!tmp) {
    free(buf);
    return 0;
  }
  char *line = buf;
  while (*line && tmp->count < MAX_SERVERS) {
    char *next = strchr(line, '\n');
    if (next)
      *next++ = 0;
    size_t n = strlen(line);
    if (n && line[n - 1] == '\r')
      line[n - 1] = 0;
    if (*line && *line != '#' && *line != '*') {
      char *f[15];
      int nf = columns(line, f, 15);
      if (nf == 15 && valid_ipv4(f[1]) && strlen(f[6]) == 2 &&
          isalpha((unsigned char)f[6][0]) && isalpha((unsigned char)f[6][1])) {
        char *profile = decode(f[14]);
        unsigned short port;
        if (profile && profile_endpoint(profile, f[1], &port)) {
          Server *s = &tmp->servers[tmp->count++];
          copy(s->host, sizeof(s->host), f[0]);
          copy(s->ip, sizeof(s->ip), f[1]);
          copy(s->country, sizeof(s->country), f[5]);
          copy(s->code, sizeof(s->code), f[6]);
          s->score = number(f[2]);
          s->ping = number(f[3]);
          s->speed = number(f[4]);
          s->sessions = number(f[7]);
          s->profile = profile;
        } else
          free(profile);
      }
    }
    if (!next)
      break;
    line = next;
  }
  free(buf);
  if (!tmp->count) {
    catalog_free(tmp);
    free(tmp);
    return 0;
  }
  catalog_free(c);
  *c = *tmp;
  free(tmp);
  return 1;
}
static char *trim(char *s) {
  while (*s == ' ' || *s == '\t')
    s++;
  size_t n = strlen(s);
  while (n && (s[n - 1] == '\r' || s[n - 1] == ' ' || s[n - 1] == '\t'))
    s[--n] = 0;
  return s;
}
static int endpoint_line(const char *s, const char *ip, unsigned short *port) {
  char host[64], extra;
  unsigned p;
  if (sscanf(s, "remote %63s %u %c", host, &p, &extra) != 2 ||
      strcmp(ip, host) || p == 0 || p > 65535)
    return 0;
  *port = (unsigned short)p;
  return 1;
}
int profile_endpoint(const char *profile, const char *ip,
                     unsigned short *port) {
  if (!profile || strlen(profile) >= MAX_PROFILE || !valid_ipv4(ip))
    return 0;
  char *buf = malloc(strlen(profile) + 1);
  if (!buf)
    return 0;
  strcpy(buf, profile);
  int remote = 0, tcp = 0;
  char *line = buf;
  while (line) {
    char *next = strchr(line, '\n');
    if (next)
      *next++ = 0;
    char *s = trim(line);
    if (!strncmp(s, "remote ", 7)) {
      if (remote || !endpoint_line(s, ip, port)) {
        free(buf);
        return 0;
      }
      remote = 1;
    }
    if (!strcmp(s, "proto tcp") || !strcmp(s, "proto tcp-client"))
      tcp = 1;
    line = next;
  }
  free(buf);
  return remote && tcp;
}
static int append(char *out, size_t cap, size_t *n, const char *s) {
  size_t len = strlen(s);
  if (*n + len + 2 > cap)
    return 0;
  memcpy(out + *n, s, len);
  *n += len;
  out[(*n)++] = '\n';
  out[*n] = 0;
  return 1;
}
int profile_sanitize(const char *profile, const char *ip, char *out,
                     size_t cap) {
  unsigned short port;
  if (!cap || !profile_endpoint(profile, ip, &port))
    return 0;
  char *buf = malloc(strlen(profile) + 1);
  if (!buf)
    return 0;
  strcpy(buf, profile);
  const char *fixed[] = {"client",
                         "dev tun",
                         "proto tcp",
                         "proto tcp-client",
                         "nobind",
                         "persist-key",
                         "persist-tun",
                         "remote-cert-tls server",
                         "resolv-retry infinite",
                         "auth SHA1",
                         "auth SHA256",
                         "auth SHA512",
                         "cipher AES-128-CBC",
                         "cipher AES-256-CBC",
                         "cipher AES-128-GCM",
                         "cipher AES-256-GCM",
                         "verb 3",
                         "verb 4",
                         "mute 20",
                         "mute-replay-warnings",
                         "auth-nocache",
                         NULL};
  size_t n = 0;
  int block = 0, seen = 0, client = 0, dev = 0, remote = 0, ok = 1;
  out[0] = 0;
  for (char *line = buf; line;) {
    char *next = strchr(line, '\n');
    if (next)
      *next++ = 0;
    char *s = trim(line);
    int allowed = 0;
    if (!*s || *s == '#' || *s == ';') {
      line = next;
      continue;
    }
    if (block) {
      const char *end = block == 1   ? "</ca>"
                        : block == 2 ? "</cert>"
                                     : "</key>";
      if (!strcmp(s, end)) {
        seen |= 1 << (block - 1);
        block = 0;
        allowed = 1;
      } else {
        allowed = !strcmp(s, "-----BEGIN CERTIFICATE-----") ||
                  !strcmp(s, "-----END CERTIFICATE-----") ||
                  !strcmp(s, "-----BEGIN PRIVATE KEY-----") ||
                  !strcmp(s, "-----END PRIVATE KEY-----") ||
                  !strcmp(s, "-----BEGIN RSA PRIVATE KEY-----") ||
                  !strcmp(s, "-----END RSA PRIVATE KEY-----");
        if (!allowed) {
          allowed = 1;
          for (char *p = s; *p; p++)
            if (b64val((unsigned char)*p) < 0 && *p != '=') {
              allowed = 0;
              break;
            }
        }
      }
    } else if (!strcmp(s, "<ca>") || !strcmp(s, "<cert>") ||
               !strcmp(s, "<key>")) {
      block = !strcmp(s, "<ca>") ? 1 : !strcmp(s, "<cert>") ? 2 : 3;
      allowed = !(seen & (1 << (block - 1)));
    } else if (!strncmp(s, "remote ", 7)) {
      allowed = !remote && endpoint_line(s, ip, &port);
      remote = 1;
    } else {
      for (int i = 0; fixed[i]; i++)
        if (!strcmp(s, fixed[i]))
          allowed = 1;
      if (!strcmp(s, "client"))
        client = 1;
      if (!strcmp(s, "dev tun"))
        dev = 1;
      /* Old public profiles may ask for compression. Do not enable it. */
      if (!strcmp(s, "comp-lzo") || !strcmp(s, "comp-lzo yes") ||
          !strcmp(s, "comp-lzo no")) {
        line = next;
        continue;
      }
    }
    if (!allowed || !append(out, cap, &n, s)) {
      ok = 0;
      break;
    }
    line = next;
  }
  free(buf);
  if (!ok || block || seen != 7 || !client || !dev) {
    out[0] = 0;
    return 0;
  }
  return 1;
}
