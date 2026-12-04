/**
 * pt-BR — default language and the reference shape for all other dictionaries.
 * Adding a key here makes TypeScript require it in en.ts and es.ts.
 * Placeholders use {name} syntax and must match across languages (tested).
 */
const ptBR = {
  common: {
    loading: 'Carregando…',
    retry: 'Tentar novamente',
    comingSoon: 'Em breve',
    goHome: 'Ir para o início',
    backToLogin: 'Voltar para o login',
  },
  language: {
    label: 'Idioma',
    change: 'Alterar idioma',
    saveError: 'Não foi possível salvar o idioma. Tente novamente.',
  },
  auth: {
    login: {
      title: 'Entrar',
      subtitle: 'Acesse com o e-mail e a senha da sua conta.',
      email: 'E-mail',
      password: 'Senha',
      showPassword: 'Mostrar senha',
      hidePassword: 'Ocultar senha',
      submit: 'Entrar',
      submitting: 'Entrando…',
      forgot: 'Esqueceu a senha?',
      noSignup: 'As contas são criadas pela administração da Zap Pro. Não há cadastro público.',
    },
    forgot: {
      title: 'Recuperar senha',
      description: 'Informe o e-mail da sua conta. Enviaremos um link para criar uma nova senha.',
      submit: 'Enviar link',
      submitting: 'Enviando…',
      successTitle: 'Verifique seu e-mail',
      successBody:
        'Se houver uma conta com o e-mail {email}, você receberá um link para redefinir a senha. O link expira em 1 hora.',
    },
    reset: {
      title: 'Criar nova senha',
      description: 'Escolha uma nova senha para a sua conta.',
      newPassword: 'Nova senha',
      confirmPassword: 'Confirmar nova senha',
      requirements: 'Mínimo de 10 caracteres, com letras maiúsculas, minúsculas e números.',
      submit: 'Salvar nova senha',
      submitting: 'Salvando…',
      verifying: 'Validando o link de recuperação…',
      invalidTitle: 'Link inválido ou expirado',
      invalidBody: 'Este link de recuperação não é mais válido. Solicite um novo link.',
      requestNew: 'Solicitar novo link',
    },
    errors: {
      emailRequired: 'Informe o e-mail.',
      emailInvalid: 'Informe um e-mail válido.',
      passwordRequired: 'Informe a senha.',
      invalidCredentials: 'E-mail ou senha incorretos.',
      rateLimited: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
      network: 'Não foi possível conectar ao servidor. Verifique sua conexão.',
      userBanned: 'Esta conta está bloqueada. Fale com a administração.',
      weakPassword: 'A senha não atende aos requisitos de segurança.',
      samePassword: 'A nova senha deve ser diferente da senha atual.',
      passwordTooShort: 'A senha deve ter pelo menos 10 caracteres.',
      passwordComposition: 'A senha deve conter letras maiúsculas, minúsculas e números.',
      passwordMismatch: 'As senhas não coincidem.',
      generic: 'Ocorreu um erro inesperado. Tente novamente.',
    },
    reasons: {
      sessionExpired: 'Sua sessão expirou. Entre novamente.',
      deactivated: 'Sua conta foi desativada. Fale com a administração da Zap Pro.',
      noProfile: 'Sua conta não está configurada para acessar o sistema. Fale com a administração.',
      signedOut: 'Você saiu da sua conta.',
      passwordUpdated: 'Senha alterada com sucesso.',
      loginRequired: 'Entre para continuar.',
    },
  },
  roles: {
    admin: 'Administrador (ADM)',
    coordinator: 'Coordenador',
    supervisor: 'Encarregado',
  },
  scope: {
    all: 'Todos os condomínios',
    assigned: 'Condomínios atribuídos',
    generalCoordinator: 'Coordenador geral',
  },
  nav: {
    main: 'Navegação principal',
    open: 'Abrir menu',
    close: 'Fechar menu',
    sectionAdmin: 'Administração',
    sectionOperations: 'Operação',
    home: 'Início',
    condominiums: 'Condomínios',
    team: 'Equipe',
    qrCodes: 'QR Codes',
    occurrences: 'Ocorrências',
    audit: 'Auditoria',
    settings: 'Configurações',
  },
  topbar: {
    notifications: 'Notificações',
    notificationsSoon: 'Notificações estarão disponíveis em breve.',
  },
  account: {
    menu: 'Menu da conta',
    role: 'Perfil',
    access: 'Acesso',
    lastSignIn: 'Sessão iniciada em {date}',
    signOut: 'Sair',
    signingOut: 'Saindo…',
  },
  home: {
    greeting: 'Olá, {name}',
    adminIntro: 'Área administrativa da Zap Pro Connect.',
    opsIntro: 'Sua área de trabalho na Zap Pro Connect.',
    accessTitle: 'Seu acesso',
    roleLabel: 'Perfil',
    scopeLabel: 'Abrangência',
    condominiumsTitle: 'Condomínios acessíveis',
    condominiumsCount: 'Total: {count}',
    condominiumsEmpty: 'Nenhum condomínio atribuído à sua conta até o momento.',
    condominiumsAllNote: 'Seu acesso inclui automaticamente os condomínios cadastrados no futuro.',
    condominiumsError: 'Não foi possível carregar os condomínios.',
    nextTitle: 'Em desenvolvimento',
    nextBody:
      'Os módulos de gestão, QR Codes, ocorrências e notificações serão disponibilizados nas próximas etapas.',
  },
  errors: {
    accessDeniedTitle: 'Acesso negado',
    accessDeniedBody: 'Seu perfil não tem permissão para acessar esta área.',
    notFoundTitle: 'Página não encontrada',
    notFoundBody: 'O endereço acessado não existe.',
    configTitle: 'Aplicação não configurada',
    configBody: 'As variáveis de configuração do Supabase estão ausentes ou inválidas.',
    unexpectedTitle: 'Algo deu errado',
    unexpectedBody: 'Ocorreu um erro inesperado ao carregar esta página.',
    reload: 'Recarregar',
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
/** Shape every dictionary must satisfy (same keys, string leaves). */
export type Messages = Widen<typeof ptBR>;

export default ptBR satisfies Messages;
