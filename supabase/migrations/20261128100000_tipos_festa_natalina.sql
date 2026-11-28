-- Novos tipos de evento pedidos pela Aline (28/11/2026): "Festa" e "Natalina".
alter type public.tipo_evento add value if not exists 'festa' before 'outro';
alter type public.tipo_evento add value if not exists 'natalina' before 'outro';
