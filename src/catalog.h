#ifndef LOCALVPN_CATALOG_H
#define LOCALVPN_CATALOG_H
#include <stddef.h>
#define MAX_SERVERS 1024
#define MAX_FEED (16u * 1024u * 1024u)
typedef struct {
  char host[128], ip[16], country[96], code[3];
  unsigned long score, ping, speed, sessions;
} Server;
typedef struct {
  Server servers[MAX_SERVERS];
  size_t count;
} Catalog;
int valid_ipv4(const char *s);
/* ASCII DNS hostname only: no URL, port, shell syntax or IP literal. */
int valid_sstp_host(const char *s);
/* VPN Gate aliases are candidates, not a claim of SSTP support. */
int catalog_sstp_host(const char *alias, char *out, size_t cap);
void catalog_free(Catalog *c);
int catalog_parse(Catalog *c, const char *data, size_t len);
#endif
