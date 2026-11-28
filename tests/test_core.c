#include "catalog.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Deliberately dummy PEM, never a real key/server. The tunnel engine checks
 * PKI. */
static const char *profile =
    "# VPN Gate test\r\n\r\nclient\r\ndev tun\r\nproto tcp\r\n"
    "remote 203.0.113.7 443\r\nresolv-retry infinite\r\nnobind\r\n"
    "persist-key\r\npersist-tun\r\ncipher AES-128-CBC\r\nauth SHA1\r\nverb "
    "3\r\n"
    "\r\n<ca>\r\n-----BEGIN CERTIFICATE-----\r\nQUJDRA==\r\n-----END "
    "CERTIFICATE-----\r\n</ca>\r\n"
    "<cert>\r\n-----BEGIN CERTIFICATE-----\r\nQUJDRA==\r\n-----END "
    "CERTIFICATE-----\r\n</cert>\r\n"
    "<key>\r\n-----BEGIN PRIVATE KEY-----\r\nQUJDRA==\r\n-----END PRIVATE "
    "KEY-----\r\n</key>\r\n";
static int assertions;
#define CHECK(x)                                                               \
  do {                                                                         \
    assertions++;                                                              \
    if (!(x)) {                                                                \
      fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #x);                     \
      exit(1);                                                                 \
    }                                                                          \
  } while (0)
static char *encode(const char *s) {
  static const char table[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  size_t len = strlen(s), n = 0;
  char *out = malloc(4 * ((len + 2) / 3) + 1);
  CHECK(out);
  for (size_t i = 0; i < len; i += 3) {
    unsigned a = (unsigned char)s[i],
             b = i + 1 < len ? (unsigned char)s[i + 1] : 0,
             c = i + 2 < len ? (unsigned char)s[i + 2] : 0;
    unsigned v = (a << 16) | (b << 8) | c;
    out[n++] = table[v >> 18];
    out[n++] = table[(v >> 12) & 63];
    out[n++] = i + 1 < len ? table[(v >> 6) & 63] : '=';
    out[n++] = i + 2 < len ? table[v & 63] : '=';
  }
  out[n] = 0;
  return out;
}
static char *feed(const char *p, const char *country) {
  char *b64 = encode(p);
  size_t cap = strlen(b64) + 1024;
  char *out = malloc(cap);
  CHECK(out);
  snprintf(out, cap,
           "*vpn_servers\r\n#HostName,IP,Score,Ping,Speed,CountryLong,"
           "CountryShort,NumVpnSessions,Uptime,TotalUsers,TotalTraffic,LogType,"
           "Operator,Message,OpenVPN_ConfigData_Base64\r\n"
           "test.example,203.0.113.7,12345,25,100000000,%s,JP,5,123,456,789,2,"
           "operator,message,%s\r\n*\r\n",
           country, b64);
  free(b64);
  return out;
}
int main(void) {
  char out[MAX_PROFILE];
  unsigned short port = 0;
  CHECK(valid_ipv4("203.0.113.7"));
  CHECK(!valid_ipv4("256.1.1.1"));
  CHECK(!valid_ipv4("1.2.3.4 evil"));
  CHECK(!valid_ipv4("01.2.3.4"));
  CHECK(!valid_ipv4("+1.2.3.4"));
  CHECK(!valid_ipv4("1.2.3"));
  CHECK(profile_endpoint(profile, "203.0.113.7", &port));
  CHECK(port == 443);
  CHECK(!profile_endpoint(profile, "203.0.113.8", &port));
  CHECK(profile_sanitize(profile, "203.0.113.7", out, sizeof(out)));
  CHECK(strstr(out, "remote 203.0.113.7 443\n"));
  CHECK(!strstr(out, "\r"));
  CHECK(!profile_sanitize(profile, "203.0.113.7", out, 4));
  const char *unsafe[] = {"script-security 2\n",
                          "up cmd.exe\n",
                          "plugin evil.dll\n",
                          "management 0.0.0.0 9999\n",
                          "config evil.ovpn\n",
                          "ca C:\\evil.crt\n",
                          "log C:\\Windows\\evil.log\n",
                          "remote 203.0.113.8 443\n",
                          "proto udp\n",
                          "dev tap\n",
                          "setenv opt config evil\n",
                          "http-proxy 127.0.0.1 8080\n",
                          "route-up evil\n",
                          "<connection>\n",
                          "remote 203.0.113.7 443 udp\n",
                          "tls-verify evil\n",
                          "redirect-gateway def1\n",
                          NULL};
  for (int i = 0; unsafe[i]; i++) {
    char *bad = malloc(strlen(profile) + strlen(unsafe[i]) + 3);
    CHECK(bad);
    sprintf(bad, "%s\n%s", profile, unsafe[i]);
    CHECK(!profile_sanitize(bad, "203.0.113.7", out, sizeof(out)));
    free(bad);
  }
  char *bad = malloc(strlen(profile) + 128);
  CHECK(bad);
  sprintf(bad, "%s\n<ca>\nQUJD\n</ca>\n", profile);
  CHECK(!profile_sanitize(bad, "203.0.113.7", out, sizeof(out)));
  strcpy(bad, profile);
  char *key = strstr(bad, "QUJDRA==");
  CHECK(key);
  memcpy(key, "up evil!", 8);
  CHECK(!profile_sanitize(bad, "203.0.113.7", out, sizeof(out)));
  free(bad);
  char *compressed = malloc(strlen(profile) + 32);
  CHECK(compressed);
  sprintf(compressed, "%scomp-lzo\n", profile);
  CHECK(profile_sanitize(compressed, "203.0.113.7", out, sizeof(out)));
  CHECK(!strstr(out, "comp-lzo"));
  free(compressed);
  Catalog *c = calloc(1, sizeof(*c));
  CHECK(c);
  char *csv = feed(profile, "Japan");
  CHECK(catalog_parse(c, csv, strlen(csv)));
  CHECK(c->count == 1);
  CHECK(!strcmp(c->servers[0].country, "Japan"));
  CHECK(c->servers[0].speed == 100000000);
  CHECK(c->servers[0].sessions == 5);
  CHECK(profile_sanitize(c->servers[0].profile, c->servers[0].ip, out,
                         sizeof(out)));
  free(csv);
  CHECK(!catalog_parse(c, "<html>Error</html>", 18));
  CHECK(c->count == 1); /* Preserve existing results on failure. */
  CHECK(!catalog_parse(c, "abc", MAX_FEED + 1u));
  CHECK(!catalog_parse(c, "abc\0def", 7));
  CHECK(!catalog_parse(c, "", 0));
  csv = feed(profile, "\"Korea, Republic of\"");
  CHECK(catalog_parse(c, csv, strlen(csv)));
  CHECK(!strcmp(c->servers[0].country, "Korea, Republic of"));
  free(csv);
  csv = feed("client\nproto udp\nremote 203.0.113.7 443\n", "Japan");
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  csv = feed(profile, "Japan");
  char *last = strrchr(csv, ',');
  CHECK(last);
  last[1] = '!';
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  catalog_free(c);
  CHECK(!c->count);
  catalog_free(c);
  free(c);
  /* Regression: process blank lines, and reject commands after them. */
  CHECK(profile_sanitize(profile, "203.0.113.7", out, sizeof(out)));
  puts("All core tests passed.");
  printf("%d checks\n", assertions);
  return 0;
}
