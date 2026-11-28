#include "catalog.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static int checks;
#define CHECK(x)                                                               \
  do {                                                                         \
    checks++;                                                                  \
    if (!(x)) {                                                                \
      fprintf(stderr, "FAIL %d: %s\n", __LINE__, #x);                          \
      exit(1);                                                                 \
    }                                                                          \
  } while (0)
static char *feed(const char *alias, const char *ip, const char *country,
                  const char *last) {
  size_t cap =
      strlen(alias) + strlen(ip) + strlen(country) + strlen(last) + 1024;
  char *out = malloc(cap);
  CHECK(out);
  snprintf(out, cap,
           "*vpn_servers\r\n#HostName,IP,Score,Ping,Speed,CountryLong,"
           "CountryShort,NumVpnSessions,Uptime,TotalUsers,TotalTraffic,LogType,"
           "Operator,Message,ProtocolSpecificField\r\n\r\n%s,%s,12345,25,"
           "100000000,%s,JP,5,123,456,789,2,operator,message,%s\r\n*\r\n",
           alias, ip, country, last);
  return out;
}
int main(void) {
  CHECK(valid_ipv4("203.0.113.7"));
  CHECK(!valid_ipv4("256.1.1.1"));
  CHECK(!valid_ipv4("01.2.3.4"));
  CHECK(!valid_ipv4("+1.2.3.4"));
  CHECK(!valid_ipv4("1.2.3.4 evil"));
  CHECK(!valid_ipv4(NULL));
  const char *valid[] = {"vpn123.opengw.net", "public-vpn-5.opengw.net",
                         "my-vpn.example.com", "VPN.Example.COM", NULL};
  for (int i = 0; valid[i]; i++)
    CHECK(valid_sstp_host(valid[i]));
  const char *invalid[] = {"",
                           "localhost",
                           "203.0.113.7",
                           "999.999.999.999",
                           "https://vpn.example.com",
                           "vpn.example.com:443",
                           "vpn.example.com/path",
                           "x\ny.example.com",
                           "x\ry.example.com",
                           "x\".example.com",
                           "x;cmd.example.com",
                           "x%.example.com",
                           "x .example.com",
                           "x..example.com",
                           "-x.example.com",
                           "x-.example.com",
                           "x.example.com.",
                           "..",
                           "x.example.com@evil.test",
                           "[::1]",
                           NULL};
  for (int i = 0; invalid[i]; i++)
    CHECK(!valid_sstp_host(invalid[i]));
  CHECK(!valid_sstp_host(NULL));
  char out[128];
  CHECK(catalog_sstp_host("vpn123", out, sizeof(out)));
  CHECK(!strcmp(out, "vpn123.opengw.net"));
  CHECK(catalog_sstp_host("VPN123.OPENGW.NET", out, sizeof(out)));
  CHECK(!strcmp(out, "vpn123.opengw.net"));
  CHECK(!catalog_sstp_host("vpn123.evil.com", out, sizeof(out)));
  CHECK(!catalog_sstp_host("opengw.net.evil.org", out, sizeof(out)));
  CHECK(!catalog_sstp_host("vpn123", out, 4));
  CHECK(!catalog_sstp_host("bad/name", out, sizeof(out)));
  CHECK(!catalog_sstp_host(NULL, out, sizeof(out)));
  CHECK(!catalog_sstp_host("", out, sizeof(out)));
  Catalog *c = calloc(1, sizeof(*c));
  CHECK(c);
  char *csv = feed("vpn123", "203.0.113.7", "Japan", "");
  CHECK(catalog_parse(c, csv, strlen(csv)));
  CHECK(c->count == 1);
  CHECK(!strcmp(c->servers[0].host, "vpn123.opengw.net"));
  CHECK(!strcmp(c->servers[0].country, "Japan"));
  CHECK(c->servers[0].speed == 100000000);
  CHECK(c->servers[0].sessions == 5);
  free(csv);
  /* The protocol-specific field must NOT determine or imply SSTP support. */
  const char *ignored[] = {"not-base64!", "up evil.exe", "unrelated-data", "",
                           NULL};
  for (int i = 0; ignored[i]; i++) {
    csv = feed("vpn123", "203.0.113.7", "Japan", ignored[i]);
    CHECK(catalog_parse(c, csv, strlen(csv)));
    free(csv);
  }
  csv = feed("vpn123", "203.0.113.7", "\"Korea, Republic of\"", "");
  CHECK(catalog_parse(c, csv, strlen(csv)));
  CHECK(!strcmp(c->servers[0].country, "Korea, Republic of"));
  free(csv);
  csv = feed("vpn123", "203.0.113.7", "\"A \"\"quoted\"\" country\"", "");
  CHECK(catalog_parse(c, csv, strlen(csv)));
  CHECK(!strcmp(c->servers[0].country, "A \"quoted\" country"));
  free(csv);
  CHECK(!catalog_parse(c, "<html>Error</html>", 18));
  CHECK(c->count == 1);
  CHECK(!catalog_parse(c, "abc", MAX_FEED + 1u));
  CHECK(!catalog_parse(c, "abc\0def", 7));
  CHECK(!catalog_parse(c, "", 0));
  CHECK(!catalog_parse(c, NULL, 2));
  csv = feed("vpn123.evil.test", "203.0.113.7", "Japan", "");
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  csv = feed("vpn123", "256.1.1.1", "Japan", "");
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  csv = feed("vpn123", "203.0.113.7", "\"unterminated", "");
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  csv = feed("vpn123", "203.0.113.7", "bad\tcountry", "");
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  csv = feed("vpn123", "203.0.113.7", "Japan", "\"unterminated");
  CHECK(!catalog_parse(c, csv, strlen(csv)));
  free(csv);
  csv = feed("vpn123", "203.0.113.7", "Japan", "");
  size_t len = strlen(csv);
  char *dupe = malloc(len * 2 + 1);
  CHECK(dupe);
  memcpy(dupe, csv, len);
  memcpy(dupe + len, csv, len + 1);
  CHECK(catalog_parse(c, dupe, len * 2));
  CHECK(c->count == 1);
  free(dupe);
  free(csv);
  char longhost[256];
  memset(longhost, 'a', sizeof(longhost));
  longhost[200] = 0;
  CHECK(!valid_sstp_host(longhost));
  longhost[64] = 0;
  strcat(longhost, ".example.net");
  CHECK(!valid_sstp_host(longhost));
  /* Exercise malformed input with ASan/UBSan, deterministic random bytes. */
  unsigned random = 1234567;
  for (int i = 0; i < 1000; i++) {
    char junk[256];
    size_t n = (size_t)(i % 255 + 1);
    for (size_t j = 0; j < n; j++) {
      random = random * 1664525u + 1013904223u;
      junk[j] = (char)(random >> 24);
    }
    CHECK(!catalog_parse(c, junk, n));
  }
  catalog_free(c);
  CHECK(!c->count);
  catalog_free(c);
  free(c);
  printf(
      "All %d SSTP metadata/validation checks passed. No live tunnel tested.\n",
      checks);
  return 0;
}
