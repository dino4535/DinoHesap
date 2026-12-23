FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /kaynak
COPY src/aktarim.csproj src/
RUN dotnet restore src/aktarim.csproj
COPY src/ src/
RUN dotnet publish src/aktarim.csproj -c Release -o /cikti --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
ENV TZ=Europe/Istanbul
COPY --from=build /cikti .
COPY openssl-eski.cnf .
# Bağlanan klasörün sahibi sunucuda app (uid 1654) olmalı; kur.sh ayarlar.
RUN mkdir /yedek && chown app /yedek
USER app
EXPOSE 8080
ENTRYPOINT ["dotnet", "aktarim.dll"]
