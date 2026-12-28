cask "m3-code" do
  version "0.1.69"
  sha256 "536dceb96222dbc725619fa256ee7770c9d51475c78aa50cc3805227d6507592"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
