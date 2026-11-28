#ifndef LOCALVPN_CATALOG_H
#define LOCALVPN_CATALOG_H
#include <stddef.h>
#define MAX_SERVERS 1024
#define MAX_PROFILE 65536
#define MAX_FEED (16u * 1024u * 1024u)
typedef struct {
  char host[128], ip[16], country[96], code[3];
  unsigned long score, ping, speed, sessions;
  char *profile;
} Server;
typedef struct {
  Server servers[MAX_SERVERS];
  size_t count;
} Catalog;
int valid_ipv4(const char *s);
void catalog_free(Catalog *c);
int catalog_parse(Catalog *c, const char *data, size_t len);
/* Extract only a numeric IPv4 TCP endpoint; never execute feed directives. */
int profile_endpoint(const char *profile, const char *ip, unsigned short *port);
/* Fail closed: unknown directives and file references are rejected. */
int profile_sanitize(const char *profile, const char *ip, char *out,
                     size_t cap);
#endif
