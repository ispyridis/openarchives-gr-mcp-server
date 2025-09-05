#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';

// Types for OpenArchives.gr API
interface SearchAPIResponse {
  apiKey: string;
  totalResults: number;
  page: number;
  pageSize: number;
  results: SearchAPIBriefItem[];
}

interface SearchAPIBriefItem {
  uri: string;
  dc_title: string[];
  ekt_type: string[];
  dc_creator: string[];
  dc_date: string[];
  dc_description: string[];
  thumbnail?: string;
  provider?: string;
  dataProvider?: string;
}

interface DocumentMetadata {
  uri: string;
  title: string;
  creator: string[];
  date: string[];
  description: string[];
  type: string[];
  provider?: string;
  dataProvider?: string;
  subjects?: string[];
  language?: string[];
  rights?: string[];
}

class OpenArchivesServer {
  private server: Server;
  private apiKey: string;
  private baseUrl = 'https://www.openarchives.gr/aggregator-openarchives/api/search.json';

  constructor() {
    this.server = new Server(
      {
        name: 'openarchives-gr',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    // Get API key from environment variable
    this.apiKey = process.env.OPENARCHIVES_API_KEY || '';
    if (!this.apiKey) {
      console.error('Warning: OPENARCHIVES_API_KEY environment variable not set');
    }

    this.setupToolHandlers();
  }

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'search_archives',
            description: 'Search for documents in OpenArchives.gr Greek scientific content aggregator',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'Search query term (optional - if not provided, returns all results)',
                },
                ekt_type: {
                  type: 'string',
                  description: 'Document type filter (e.g., "Άρθρο", "Διπλωματική εργασία", "Διδακτορική διατριβή")',
                },
                page: {
                  type: 'number',
                  description: 'Page number for pagination (default: 1)',
                  default: 1,
                },
                preferredLanguage: {
                  type: 'string',
                  description: 'Preferred language for results (el for Greek, en for English)',
                  enum: ['el', 'en'],
                  default: 'el',
                },
                enableURITypeValues: {
                  type: 'boolean',
                  description: 'Whether to use URI values for ekt_type parameter',
                  default: false,
                },
                limit: {
                  type: 'number',
                  description: 'Maximum number of results to return (default: 50)',
                  default: 50,
                },
              },
            },
          },
          {
            name: 'get_document_metadata',
            description: 'Get full metadata for a specific document using its URI',
            inputSchema: {
              type: 'object',
              properties: {
                uri: {
                  type: 'string',
                  description: 'The HTTP URI of the document from search results',
                },
                format: {
                  type: 'string',
                  description: 'Metadata format to retrieve',
                  enum: ['json', 'xml', 'html'],
                  default: 'json',
                },
              },
              required: ['uri'],
            },
          },
          {
            name: 'get_document_types',
            description: 'Get available document types for filtering searches',
            inputSchema: {
              type: 'object',
              properties: {
                language: {
                  type: 'string',
                  description: 'Language for type names (el for Greek, en for English)',
                  enum: ['el', 'en'],
                  default: 'el',
                },
              },
            },
          },
          {
            name: 'browse_collections',
            description: 'Browse available collections and providers in OpenArchives.gr',
            inputSchema: {
              type: 'object',
              properties: {
                provider: {
                  type: 'string',
                  description: 'Filter by specific data provider',
                },
              },
            },
          },
        ] satisfies Tool[],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'search_archives':
            return await this.searchArchives(args as any);

          case 'get_document_metadata':
            return await this.getDocumentMetadata(args as any);

          case 'get_document_types':
            return await this.getDocumentTypes(args as any);

          case 'browse_collections':
            return await this.browseCollections(args as any);

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        return {
          content: [
            {
              type: 'text',
              text: `Error: ${errorMessage}`,
            },
          ],
          isError: true,
        };
      }
    });
  }

  private async searchArchives(args: {
    query?: string;
    ekt_type?: string;
    page?: number;
    preferredLanguage?: string;
    enableURITypeValues?: boolean;
    limit?: number;
  }) {
    if (!this.apiKey) {
      throw new Error('OpenArchives.gr API key not configured. Please set OPENARCHIVES_API_KEY environment variable.');
    }

    const params = new URLSearchParams({
      apiKey: this.apiKey,
      page: String(args.page || 1),
      preferredLanguage: args.preferredLanguage || 'el',
      enableURITypeValues: String(args.enableURITypeValues || false),
    });

    if (args.query) {
      params.append('query', args.query);
    }
    if (args.ekt_type) {
      params.append('ekt_type', args.ekt_type);
    }

    const response = await axios.get<SearchAPIResponse>(`${this.baseUrl}?${params}`);
    const data = response.data;

    // Limit results if specified
    const results = args.limit ? data.results.slice(0, args.limit) : data.results;

    const formattedResults = results.map(item => ({
      uri: item.uri,
      title: item.dc_title?.[0] || 'No title',
      creators: item.dc_creator || [],
      dates: item.dc_date || [],
      descriptions: item.dc_description || [],
      types: item.ekt_type || [],
      provider: item.provider,
      dataProvider: item.dataProvider,
      thumbnail: item.thumbnail,
    }));

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            totalResults: data.totalResults,
            page: data.page,
            pageSize: data.pageSize,
            resultsShown: results.length,
            hasMore: (data.page * data.pageSize) < data.totalResults,
            results: formattedResults,
          }, null, 2),
        },
      ],
    };
  }

  private async getDocumentMetadata(args: { uri: string; format?: string }) {
    const format = args.format || 'json';
    let url = args.uri;

    // Append format suffix if needed
    if (format === 'json' && !url.endsWith('/json')) {
      url += '/json';
    } else if (format === 'xml' && !url.endsWith('/xml')) {
      url += '/xml';
    }

    const headers: any = {};
    if (format === 'json') {
      headers['Accept'] = 'application/ld+json';
    } else if (format === 'xml') {
      headers['Accept'] = 'application/rdf+xml';
    } else if (format === 'html') {
      headers['Accept'] = 'text/html';
    }

    const response = await axios.get(url, { headers });

    let content: string;
    if (format === 'json') {
      content = typeof response.data === 'object' ? JSON.stringify(response.data, null, 2) : response.data;
    } else {
      content = response.data;
    }

    return {
      content: [
        {
          type: 'text',
          text: `Document metadata for ${args.uri} (${format} format):\n\n${content}`,
        },
      ],
    };
  }

  private async getDocumentTypes(args: { language?: string }) {
    // Common document types in OpenArchives.gr
    const typesEL = [
      'Άρθρο',
      'Διπλωματική εργασία', 
      'Διδακτορική διατριβή',
      'Βιβλίο',
      'Κεφάλαιο βιβλίου',
      'Πρακτικά συνεδρίου',
      'Τεχνική έκθεση',
      'Εικόνα',
      'Χάρτης',
      'Ηχητικό υλικό',
      'Βίντεο',
      'Λογισμικό',
      'Δεδομένα',
      'Άλλο',
    ];

    const typesEN = [
      'Article',
      'Master thesis',
      'Doctoral thesis',
      'Book',
      'Book chapter',
      'Conference proceedings',
      'Technical report',
      'Image',
      'Map',
      'Sound',
      'Video',
      'Software',
      'Dataset',
      'Other',
    ];

    const language = args.language || 'el';
    const types = language === 'en' ? typesEN : typesEL;

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            language,
            documentTypes: types,
            note: 'Use these types as values for the ekt_type parameter in search_archives',
          }, null, 2),
        },
      ],
    };
  }

  private async browseCollections(args: { provider?: string }) {
    // This would typically make API calls to get collection information
    // For now, we'll return some known major providers
    const majorProviders = [
      {
        name: 'Εθνικό Κέντρο Τεκμηρίωσης (EKT)',
        description: 'National Documentation Centre of Greece',
        url: 'https://www.ekt.gr/',
      },
      {
        name: 'Εθνική Βιβλιοθήκη της Ελλάδος',
        description: 'National Library of Greece',
        url: 'https://www.nlg.gr/',
      },
      {
        name: 'Εθνικό Μετσόβιο Πολυτεχνείο',
        description: 'National Technical University of Athens',
        url: 'https://www.ntua.gr/',
      },
      {
        name: 'Πανεπιστήμιο Αθηνών',
        description: 'University of Athens',
        url: 'https://www.uoa.gr/',
      },
      {
        name: 'Αριστοτέλειο Πανεπιστήμιο Θεσσαλονίκης',
        description: 'Aristotle University of Thessaloniki',
        url: 'https://www.auth.gr/',
      },
    ];

    const filtered = args.provider 
      ? majorProviders.filter(p => 
          p.name.toLowerCase().includes(args.provider!.toLowerCase()) ||
          p.description.toLowerCase().includes(args.provider!.toLowerCase())
        )
      : majorProviders;

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            providers: filtered,
            note: 'These are some major providers in OpenArchives.gr. Use search_archives to explore their content.',
          }, null, 2),
        },
      ],
    };
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('OpenArchives.gr MCP server running on stdio');
  }
}

const server = new OpenArchivesServer();
server.run().catch(console.error);
