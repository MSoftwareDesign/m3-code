cask "m3-code" do
  version "0.1.79"
  sha256 "9b21dc5c4c89e09fdeab8eed0d18199da1f134ed426a3e2170f2186600f61769"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
