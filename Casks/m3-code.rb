cask "m3-code" do
  version "0.1.55"
  sha256 "f0fb0e8184f3af6573f024c24a53fb18b1bbbf2116dfeeca26882f49e6a8935f"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
