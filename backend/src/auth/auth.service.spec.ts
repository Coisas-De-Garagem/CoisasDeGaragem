import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

describe('AuthService', () => {
  let service: AuthService;
  let usersService: {
    findOne: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
  let jwtService: { sign: jest.Mock };
  let configService: { get: jest.Mock };
  const originalFetch = global.fetch;

  beforeEach(async () => {
    usersService = {
      findOne: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    };
    jwtService = {
      sign: jest.fn().mockReturnValue('signed-jwt-token'),
    };
    configService = {
      get: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('googleLogin', () => {
    const clientId = 'test-google-client-id.apps.googleusercontent.com';

    it('throws when GOOGLE_CLIENT_ID is not configured without calling fetch', async () => {
      configService.get.mockReturnValue(undefined);
      const fetchMock = jest.fn();
      global.fetch = fetchMock as unknown as typeof fetch;

      await expect(service.googleLogin('any-token')).rejects.toThrow(
        new UnauthorizedException('Login com Google não configurado'),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('throws when Google tokeninfo returns non-ok status', async () => {
      configService.get.mockReturnValue(clientId);
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 400,
      }) as unknown as typeof fetch;

      await expect(service.googleLogin('bad-token')).rejects.toThrow(
        new UnauthorizedException('Invalid Google token'),
      );
    });

    it('throws when token audience does not match GOOGLE_CLIENT_ID', async () => {
      configService.get.mockReturnValue(` ${clientId} `);
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          aud: 'other-client-id.apps.googleusercontent.com',
          email: 'user@example.com',
          email_verified: 'true',
        }),
      }) as unknown as typeof fetch;

      await expect(service.googleLogin('valid-token')).rejects.toThrow(
        new UnauthorizedException('Token audience mismatch'),
      );
    });

    it('throws when Google email is not verified', async () => {
      configService.get.mockReturnValue(clientId);
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          aud: clientId,
          email: 'user@example.com',
          email_verified: 'false',
        }),
      }) as unknown as typeof fetch;

      await expect(service.googleLogin('valid-token')).rejects.toThrow(
        new UnauthorizedException('Google email not verified'),
      );
    });

    it('authenticates an existing user and strips password', async () => {
      configService.get.mockReturnValue(clientId);
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          aud: clientId,
          email: 'existing@example.com',
          email_verified: 'true',
          name: 'Existing User',
          picture: 'https://lh3.googleusercontent.com/avatar.png',
        }),
      }) as unknown as typeof fetch;

      usersService.findOne.mockResolvedValue({
        id: 'user-1',
        email: 'existing@example.com',
        name: 'Existing User',
        role: 'USER',
        password: 'hashed-password',
        avatarUrl: 'https://example.com/existing-avatar.png',
      });

      const result = await service.googleLogin('token+with/chars');

      expect(global.fetch).toHaveBeenCalledWith(
        'https://oauth2.googleapis.com/tokeninfo?id_token=token%2Bwith%2Fchars',
      );
      expect(usersService.create).not.toHaveBeenCalled();
      expect(usersService.update).not.toHaveBeenCalled();
      expect(result).toEqual({
        token: 'signed-jwt-token',
        expiresIn: 3600,
        user: {
          id: 'user-1',
          email: 'existing@example.com',
          name: 'Existing User',
          role: 'USER',
          avatarUrl: 'https://example.com/existing-avatar.png',
        },
      });
    });

    it('auto-registers a new user when not found', async () => {
      configService.get.mockReturnValue(clientId);
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
          aud: clientId,
          email: 'new@example.com',
          email_verified: true,
          name: 'New User',
          picture: 'https://lh3.googleusercontent.com/new.png',
        }),
      }) as unknown as typeof fetch;

      usersService.findOne.mockResolvedValue(null);
      usersService.create.mockResolvedValue({
        id: 'user-2',
        email: 'new@example.com',
        name: 'New User',
        role: 'USER',
        password: 'hashed-dummy-password',
        avatarUrl: 'https://lh3.googleusercontent.com/new.png',
      });

      const result = await service.googleLogin('new-user-token');

      expect(usersService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'new@example.com',
          name: 'New User',
          role: 'USER',
          avatarUrl: 'https://lh3.googleusercontent.com/new.png',
        }),
      );
      expect(result).toEqual({
        token: 'signed-jwt-token',
        expiresIn: 3600,
        user: {
          id: 'user-2',
          email: 'new@example.com',
          name: 'New User',
          role: 'USER',
          avatarUrl: 'https://lh3.googleusercontent.com/new.png',
        },
      });
    });
  });
});
