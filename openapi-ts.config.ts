import { defineConfig } from '@hey-api/openapi-ts';

// Generates from the PINNED spec in this repo, never from a URL, so a build is
// reproducible and offline and the diff shows which spec version produced it.
// Refresh with scripts/download-spec.sh.
export default defineConfig({
    input: './spec/openapi.yaml',
    output: {
        path: './src/generated',
    },
    // Only the operations the client calls, so what ships carries no wire code for the rest of the API.
    parser: {
        filters: {
            operations: {
                include: [
                    'GET /{ip}',
                    'GET /myip',
                    'POST /batch',
                    'GET /api/v1/entitlement',
                    'GET /api/v1/database/list',
                    'GET /api/v1/database/download',
                    'GET /api/v1/database/metadata',
                    'GET /api/v1/database/checksum',
                    'GET /api/v1/database/downloads',
                    'GET /.well-known/oauth-authorization-server',
                    'POST /oauth/device_authorization',
                    'POST /oauth/register',
                    'POST /oauth/token',
                    'POST /oauth/revoke',
                ],
            },
        },
    },
    plugins: ['@hey-api/client-fetch'],
});
